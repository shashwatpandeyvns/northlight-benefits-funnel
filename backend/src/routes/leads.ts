import {
  IDEMPOTENCY_HEADER,
  checkRequiredConsents,
  eventIdFromIdempotencyKey,
  idempotencyKeySchema,
  leadSubmissionSchema,
  normalizeContact,
  validateAnswerPath,
} from '@funnel/shared';
import type { LeadAcceptedResponse } from '@funnel/shared';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { createRepositories } from '../db';
import type { LeadRow, Repositories } from '../db/types';
import type { Env } from '../env';
import { processOutbox } from '../outbox';
import { buildLeadBundle, computeDedupeKey, computeIpHash, computeRequestHash } from '../lib/lead';
import { errorName, logEvent } from '../lib/log';
import { errorResponse, readJsonBody, zodIssuesToFields } from '../lib/http';
import { MIN_FILL_MS, isTrue, leadSettings } from '../lib/settings';
import { verifyTurnstile } from '../lib/turnstile';

/** Injection points for tests. Production uses the defaults. */
export interface LeadsRouteDeps {
  repos?: (env: Env) => Repositories;
  processOutbox?: typeof processOutbox;
  /** Used for the Turnstile verifier only. */
  fetch?: typeof fetch;
  now?: () => number;
}

/** POST /api/leads per docs/API_SPEC.md section 2, in the normative order. Mounted at /api/leads by app.ts. */
export function createLeadsRoutes(deps: LeadsRouteDeps = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const getRepos = deps.repos ?? ((env: Env) => createRepositories(env.DB));
  const runOutbox = deps.processOutbox ?? processOutbox;
  const now = deps.now ?? Date.now;

  app.post('/', async (c) => {
    const requestId = c.get('requestId');
    try {
      // 1. content-type, size, JSON, idempotency header, strict schema
      const bodyResult = await readJsonBody(c);
      if (!bodyResult.ok) return bodyResult.response;

      const keyHeader = c.req.header(IDEMPOTENCY_HEADER);
      const keyParsed = idempotencyKeySchema.safeParse(keyHeader);
      if (!keyParsed.success) {
        return errorResponse(c, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header must be a UUID');
      }
      const idempotencyKey = keyParsed.data.toLowerCase();

      const parsed = leadSubmissionSchema.safeParse(bodyResult.value);
      if (!parsed.success) {
        return errorResponse(c, 'VALIDATION_FAILED', 'Some fields are invalid', zodIssuesToFields(parsed.error.issues));
      }
      const body = parsed.data;

      const pepper = c.env.DEDUPE_PEPPER;
      if (!pepper) {
        logEvent('missing_dedupe_pepper', requestId);
        return errorResponse(c, 'INTERNAL', 'Server is not configured');
      }
      const settings = leadSettings(c.env);
      const repos = getRepos(c.env);
      const at = now();

      // 2. honeypot, minimum fill time, rate limit, Turnstile
      if (body.hp !== undefined && body.hp !== '') {
        return errorResponse(c, 'BOT_CHECK_FAILED', 'Bot check failed');
      }
      const fillMs = Date.parse(body.client.submitted_at) - Date.parse(body.client.started_at);
      if (!Number.isFinite(fillMs) || fillMs < MIN_FILL_MS) {
        return errorResponse(c, 'BOT_CHECK_FAILED', 'Bot check failed');
      }

      const ip = c.req.header('CF-Connecting-IP')?.trim() || null;
      const ipHash = ip ? await computeIpHash(pepper, ip) : null;
      if (ipHash) {
        const recent = await repos.leads.countLeadsByIpHashSince(ipHash, at - settings.rateLimitWindowMs);
        if (recent >= settings.rateLimitMax) {
          return errorResponse(c, 'RATE_LIMITED', 'Too many submissions, try again later', undefined, {
            'Retry-After': String(Math.ceil(settings.rateLimitWindowMs / 1000)),
          });
        }
      }

      const turnstile = await verifyTurnstile(c.env.TURNSTILE_SECRET, body.turnstile_token, deps.fetch ?? fetch);
      if (turnstile === 'rejected') return errorResponse(c, 'BOT_CHECK_FAILED', 'Bot check failed');
      // Explicit policy: a verifier outage fails OPEN by default (a real lead beats a missed bot); set
      // TURNSTILE_FAIL_CLOSED=true to reject instead. A missing token with a secret configured is always rejected.
      if (turnstile === 'unverified' && isTrue(c.env.TURNSTILE_FAIL_CLOSED)) {
        return errorResponse(c, 'BOT_CHECK_FAILED', 'Bot check could not be completed');
      }
      const spamCheck: LeadRow['spam_check'] =
        turnstile === 'passed' ? 'passed' : turnstile === 'unverified' ? 'unverified' : 'disabled';

      // 3. consents, normalize, hashes, flags
      const consentCheck = checkRequiredConsents(body.consents);
      if (!consentCheck.ok) {
        return errorResponse(c, 'CONSENT_REQUIRED', 'Required consent is missing or not granted');
      }
      const path = validateAnswerPath(body.answers);
      if (!path.ok) {
        // Already enforced by the schema; kept so the server never stores an unchecked path.
        return errorResponse(c, 'VALIDATION_FAILED', 'Some fields are invalid', {
          [`answers.${path.error.index}`]: path.error.message,
        });
      }
      const contact = normalizeContact(body.contact);
      const requestHash = await computeRequestHash(body);
      const dedupeKey = await computeDedupeKey(pepper, body.funnel_id, contact.email, contact.phone_e164);

      const bundle = await buildLeadBundle({
        body,
        answers: path.answers,
        idempotencyKey,
        requestHash,
        dedupeKey,
        ipHash,
        ip,
        userAgent: c.req.header('User-Agent') ?? null,
        spamCheck,
        resolvedConsents: consentCheck.resolved,
        settings,
        now: at,
      });

      // 4. one D1 batch
      let result;
      try {
        result = await repos.leads.insertLeadBundle(bundle);
      } catch (err) {
        logEvent('lead_insert_failed', requestId, errorName(err));
        return errorResponse(c, 'STORAGE_UNAVAILABLE', 'Could not save your submission, please retry');
      }

      // 6. idempotency conflict
      if (result.kind === 'idempotency_hit' && result.requestHash !== requestHash) {
        return errorResponse(c, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used with a different request');
      }

      // 5. respond, then run the inline outbox attempt after the response (new leads only)
      if (result.kind === 'inserted') {
        const leadId = result.leadId;
        const run = async (): Promise<void> => {
          try {
            await runOutbox(c.env, { trigger: 'inline', leadId });
          } catch (err) {
            logEvent('inline_outbox_failed', requestId, errorName(err));
          }
        };
        try {
          c.executionCtx.waitUntil(run());
        } catch {
          void run();
        }
      }

      const accepted: LeadAcceptedResponse = {
        ok: true,
        result: 'accepted',
        event_id: eventIdFromIdempotencyKey(idempotencyKey),
        request_id: requestId,
      };
      const res = c.json(accepted, 200);
      res.headers.set('Cache-Control', 'no-store');
      return res;
    } catch (err) {
      logEvent('lead_unhandled_error', requestId, errorName(err));
      return errorResponse(c, 'INTERNAL', 'Unexpected error, please retry');
    }
  });

  return app;
}

export const leadsRoutes = createLeadsRoutes();
