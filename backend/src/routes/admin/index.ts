import { AIRTABLE_DEFAULTS, ERROR_CODES, OUTBOX_DESTINATIONS, OUTBOX_STATUSES } from '@funnel/shared';
import type { ApiErrorResponse, ErrorCode, OutboxDestination, OutboxStatus } from '@funnel/shared';
import { Hono } from 'hono';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from '../../app';
import { createRepositories } from '../../db';
import type { DestinationStateRow, LeadRow, OutboxListFilter, Repositories } from '../../db/types';
import type { Env } from '../../env';
import { alertConfigured } from '../../integrations/alert';
import { deleteAirtableRecord } from '../../integrations/airtable';
import { runRetention } from '../../jobs/retention';
import { intVar } from '../../lib/settings';
import { processOutbox } from '../../outbox';
import { toCsv } from './csv';
import { collectExport, exportColumns } from './export';

export interface AdminDeps {
  repos?: Repositories;
  fetch?: typeof fetch;
  now?: () => number;
  processOutbox?: typeof processOutbox;
  runRetention?: typeof runRetention;
}

type Ctx = Context<AppEnv>;

const DAY_MS = 86_400_000;
const UNAUTHORIZED_LOG_INTERVAL_MS = 60_000;
/** Destinations an operator may pause and resume. Meta and the webhook are switched by their config vars. */
const PAUSABLE: readonly OutboxDestination[] = ['airtable_sync'];

function fail(c: Ctx, code: ErrorCode, message: string, fields?: Record<string, string>): Response {
  const body: ApiErrorResponse = {
    ok: false,
    error: { code, message, ...(fields ? { fields } : {}) },
    request_id: c.get('requestId') ?? crypto.randomUUID(),
  };
  return c.json(body, ERROR_CODES[code] as ContentfulStatusCode);
}

/** Constant-time string comparison: both sides are hashed to equal length, then XOR-folded. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Route label without ids, so the log never carries a lead or outbox id taken from the URL. */
function actionName(method: string, path: string): string {
  const clean = path
    .replace(/^\/api\/admin/, '')
    .replace(/\/(leads|outbox)\/(?!export$|replay$|process$)[^/]+/, '/$1/:id')
    .replace(/\/destinations\/[^/]+/, '/destinations/:destination');
  return `${method} ${clean || '/'}`;
}

function parseLimit(raw: string | undefined, def: number, max: number): number | null {
  if (raw === undefined || raw === '') return def;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= max ? n : null;
}

function parseIso(raw: string | undefined): number | null | undefined {
  if (raw === undefined || raw === '') return undefined;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

function isDestination(v: unknown): v is OutboxDestination {
  return typeof v === 'string' && (OUTBOX_DESTINATIONS as readonly string[]).includes(v);
}

/** The processor honours a pause for airtable_sync only, so pausing anything else would be a silent no-op. */
function notPausable(c: Ctx, dest: OutboxDestination): Response {
  const switchVar = dest === 'meta_capi' ? 'META_ENABLED' : 'LEAD_WEBHOOK_URL';
  return fail(c, 'VALIDATION_FAILED', `Only airtable_sync can be paused or resumed; ${dest} is switched with ${switchVar}`, {
    destination: 'must be airtable_sync',
  });
}

function isStatus(v: unknown): v is OutboxStatus {
  return typeof v === 'string' && (OUTBOX_STATUSES as readonly string[]).includes(v);
}

async function readJsonBody(c: Ctx): Promise<Record<string, unknown> | null> {
  const text = await c.req.text();
  if (text.trim() === '') return {};
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

/** Admin view of a lead. Hashes and keys are dropped; contact fields are kept (admin only). */
function leadView(l: LeadRow) {
  return {
    id: l.id,
    created_at: new Date(l.created_at).toISOString(),
    funnel_id: l.funnel_id,
    funnel_version: l.funnel_version,
    variant: l.variant,
    qualification_status: l.qualification_status,
    attorney_represented: l.attorney_represented,
    first_name: l.first_name,
    last_name: l.last_name,
    email: l.email,
    phone_e164: l.phone_e164,
    spam_check: l.spam_check,
    duplicate_count: l.duplicate_count,
    anonymized_at: iso(l.anonymized_at),
  };
}

function destinationView(s: DestinationStateRow) {
  return {
    destination: s.destination,
    period: s.period,
    calls_used: s.calls_used,
    records_synced: s.records_synced,
    consecutive_429: s.consecutive_429,
    paused_until: iso(s.paused_until),
    pause_reason: s.pause_reason,
    last_call_at: iso(s.last_call_at),
  };
}

export function createAdminRoutes(deps: AdminDeps = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const nowFn = deps.now ?? Date.now;
  const doFetch: typeof fetch = deps.fetch ?? ((input, init) => fetch(input, init));
  const repos = (c: Ctx): Repositories => deps.repos ?? createRepositories(c.env.DB);

  // At most one D1 log row per UNAUTHORIZED_LOG_INTERVAL_MS for rejected calls on this isolate, so an
  // unauthenticated flood cannot turn into unbounded D1 writes. Every rejection still goes to console.
  let lastDeniedLogAt = -Infinity;

  // Auth, no-store, and one PII-free log row per authenticated call.
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const started = nowFn();
    const expected = c.env.ADMIN_TOKEN;
    const match = /^Bearer (.+)$/.exec(c.req.header('Authorization') ?? '');
    const authed = !!expected && !!match && (await safeEqual(match[1] ?? '', expected));
    let denied: Response | undefined;
    if (authed) {
      await next();
    } else {
      denied = fail(c, 'UNAUTHORIZED', 'Missing or invalid admin token');
    }
    const status = denied ? denied.status : c.res.status;
    const action = actionName(c.req.method, new URL(c.req.url).pathname);
    if (denied) {
      // Route label and status only: never the header or any token material.
      console.warn(JSON.stringify({ event: 'admin_unauthorized', action, status }));
      const at = nowFn();
      if (at - lastDeniedLogAt < UNAUTHORIZED_LOG_INTERVAL_MS) return denied;
      lastDeniedLogAt = at;
    }
    try {
      await repos(c).logs.append({
        kind: 'admin',
        trigger_source: 'manual',
        action,
        outcome: status < 400 ? 'success' : 'error',
        http_status: status,
        duration_ms: nowFn() - started,
        error_code: authed ? null : 'UNAUTHORIZED',
        created_at: nowFn(),
      });
    } catch {
      // Logging must never change the response.
    }
    return denied;
  });

  app.onError((_err, c) => fail(c, 'INTERNAL', 'Unexpected error'));

  // ---- leads -------------------------------------------------------------------------------

  app.get('/leads', async (c) => {
    const q = c.req.query();
    const limit = parseLimit(q.limit, 50, 200);
    const from = parseIso(q.from);
    const to = parseIso(q.to);
    const fields: Record<string, string> = {};
    if (limit === null) fields.limit = 'must be 1-200';
    if (from === null) fields.from = 'invalid date';
    if (to === null) fields.to = 'invalid date';
    if (q.attorney_represented !== undefined && q.attorney_represented !== '0' && q.attorney_represented !== '1') {
      fields.attorney_represented = 'must be 0 or 1';
    }
    if (limit === null || Object.keys(fields).length > 0) return fail(c, 'VALIDATION_FAILED', 'Invalid query', fields);
    const page = await repos(c).leadReads.listLeads({
      from: from ?? undefined,
      to: to ?? undefined,
      funnel_id: q.funnel_id || undefined,
      variant: q.variant || undefined,
      attorney_represented: q.attorney_represented === undefined ? undefined : (Number(q.attorney_represented) as 0 | 1),
      limit,
      cursor: q.cursor || null,
    });
    return c.json({ ok: true, items: page.items.map(leadView), next_cursor: page.next_cursor });
  });

  // Registered before /leads/:id so "export" is never read as an id.
  app.get('/leads/export', async (c) => {
    const q = c.req.query();
    const format = q.format ?? 'csv';
    const from = parseIso(q.from);
    const to = parseIso(q.to);
    const fields: Record<string, string> = {};
    if (format !== 'csv' && format !== 'json') fields.format = 'must be csv or json';
    if (from === null) fields.from = 'invalid date';
    if (to === null) fields.to = 'invalid date';
    for (const key of ['include_answers', 'include_consents', 'include_attribution'] as const) {
      const v = q[key];
      if (v !== undefined && v !== '0' && v !== '1') fields[key] = 'must be 0 or 1';
    }
    if (Object.keys(fields).length > 0) return fail(c, 'VALIDATION_FAILED', 'Invalid query', fields);
    const opts = {
      from: from ?? undefined,
      to: to ?? undefined,
      includeAnswers: q.include_answers === '1',
      includeConsents: q.include_consents === '1',
      includeAttribution: q.include_attribution === '1',
    };
    const { records, truncated } = await collectExport(repos(c), opts);
    if (truncated) c.header('X-Export-Truncated', 'true');
    if (format === 'json') return c.json({ ok: true, count: records.length, truncated, items: records });
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="leads-export.csv"');
    return c.body(toCsv(exportColumns(opts), records));
  });

  app.get('/leads/:id', async (c) => {
    const r = repos(c);
    const detail = await r.leadReads.getLeadDetail(c.req.param('id'));
    if (!detail) return fail(c, 'NOT_FOUND', 'Lead not found');
    const logs = [];
    for (const row of detail.outbox) {
      logs.push(...(await r.logs.listRecent({ outbox_id: row.id, limit: 5 })));
    }
    return c.json({
      ok: true,
      lead: leadView(detail.lead),
      answers: detail.answers,
      consents: detail.consents,
      attribution: detail.attribution,
      outbox: detail.outbox,
      logs,
    });
  });

  app.delete('/leads/:id', async (c) => {
    const r = repos(c);
    const id = c.req.param('id');
    const detail = await r.leadReads.getLeadDetail(id);
    if (!detail) return fail(c, 'NOT_FOUND', 'Lead not found');

    const syncRows = detail.outbox.filter((o) => o.destination === 'airtable_sync');
    // A sync in flight may be creating the record right now; its record id is not known until it finishes.
    if (syncRows.some((o) => o.status === 'processing')) {
      return fail(c, 'INVALID_STATE', 'Airtable sync for this lead is in progress; retry the erasure in a few minutes');
    }
    // Any status counts: a delivered row that was later replayed (pending) or failed again (dead) keeps its record id.
    const withRef = syncRows.find((o) => o.external_ref);
    let airtable: 'deleted' | 'already_deleted' | 'not_synced' | 'record_id_unknown' | 'unknown';
    let airtableNote: string | undefined;
    if (withRef?.external_ref) {
      const res = await eraseAirtableRecord(c.env, withRef.external_ref, r, doFetch, nowFn);
      if (!res.ok) return fail(c, 'UPSTREAM_FAILED', res.message);
      airtable = res.alreadyGone ? 'already_deleted' : 'deleted';
    } else if (syncRows.some((o) => o.status === 'delivered')) {
      airtable = 'record_id_unknown';
      airtableNote = 'The lead was mirrored but Airtable returned no record id; delete the Airtable record with this lead_id by hand';
    } else if (syncRows.length > 0) {
      airtable = 'not_synced';
    } else {
      // No sync row at all: Airtable was not enabled when the lead arrived, or (before airtable_sync rows were kept
      // for the life of the lead) the row was pruned by log retention. The record id cannot be recovered here.
      const window = intVar(c.env.LOG_RETENTION_DAYS, 30) * DAY_MS;
      if (nowFn() - detail.lead.created_at > window) {
        airtable = 'unknown';
        airtableNote = 'No Airtable sync row is left for this lead; if it was mirrored, delete the Airtable record with this lead_id by hand';
      } else {
        airtable = 'not_synced';
      }
    }
    const deleted = await r.leadReads.deleteLead(id);
    if (!deleted) return fail(c, 'NOT_FOUND', 'Lead not found');
    return c.json({ ok: true, deleted: true, airtable, ...(airtableNote ? { airtable_note: airtableNote } : {}) });
  });

  // ---- outbox ------------------------------------------------------------------------------

  app.get('/outbox', async (c) => {
    const q = c.req.query();
    const limit = parseLimit(q.limit, 50, 200);
    const fields: Record<string, string> = {};
    if (limit === null) fields.limit = 'must be 1-200';
    if (q.status !== undefined && !isStatus(q.status)) fields.status = 'unknown status';
    if (q.destination !== undefined && !isDestination(q.destination)) fields.destination = 'unknown destination';
    if (limit === null || Object.keys(fields).length > 0) return fail(c, 'VALIDATION_FAILED', 'Invalid query', fields);
    const filter: OutboxListFilter = {
      status: q.status as OutboxStatus | undefined,
      destination: q.destination as OutboxDestination | undefined,
      lead_id: q.lead_id || undefined,
      limit,
      cursor: q.cursor || null,
    };
    const page = await repos(c).outbox.list(filter);
    return c.json({ ok: true, items: page.items, next_cursor: page.next_cursor });
  });

  app.post('/outbox/replay', async (c) => {
    const body = await readJsonBody(c);
    if (!body) return fail(c, 'INVALID_JSON', 'Body must be a JSON object');
    const fields: Record<string, string> = {};
    const status = body.status ?? 'dead';
    if (!isStatus(status) || status === 'processing' || status === 'delivered') {
      fields.status = 'must be dead, cancelled or pending';
    }
    if (body.destination !== undefined && !isDestination(body.destination)) fields.destination = 'unknown destination';
    const from = typeof body.from === 'string' ? Date.parse(body.from) : undefined;
    const to = typeof body.to === 'string' ? Date.parse(body.to) : undefined;
    if (from !== undefined && Number.isNaN(from)) fields.from = 'invalid date';
    if (to !== undefined && Number.isNaN(to)) fields.to = 'invalid date';
    const limit = body.limit === undefined ? 100 : body.limit;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 1000) fields.limit = 'must be 1-1000';
    if (typeof limit !== 'number' || Object.keys(fields).length > 0) return fail(c, 'VALIDATION_FAILED', 'Invalid body', fields);
    const replayed = await repos(c).outbox.replayMany(
      { status: status as OutboxStatus, destination: body.destination as OutboxDestination | undefined, from, to, limit },
      nowFn(),
    );
    return c.json({ ok: true, replayed });
  });

  app.post('/outbox/process', async (c) => {
    const body = await readJsonBody(c);
    if (!body) return fail(c, 'INVALID_JSON', 'Body must be a JSON object');
    const limit = body.limit === undefined ? 20 : body.limit;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      return fail(c, 'VALIDATION_FAILED', 'Invalid body', { limit: 'must be 1-100' });
    }
    const run = deps.processOutbox ?? processOutbox;
    const res = await run(c.env, { trigger: 'manual', limit }, { repos: repos(c), fetch: doFetch, now: nowFn });
    return c.json({
      ok: true,
      claimed: res.claimed,
      delivered: res.delivered,
      retried: res.retried,
      dead: res.dead,
      cancelled: res.cancelled,
      deferred: res.deferred,
    });
  });

  app.post('/outbox/:id/replay', async (c) => {
    const body = await readJsonBody(c);
    if (!body) return fail(c, 'INVALID_JSON', 'Body must be a JSON object');
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      return fail(c, 'VALIDATION_FAILED', 'Invalid body', { force: 'must be a boolean' });
    }
    const result = await repos(c).outbox.replay(c.req.param('id'), { now: nowFn(), force: body.force === true });
    if (result === 'not_found') return fail(c, 'NOT_FOUND', 'Outbox row not found');
    if (result === 'invalid_state') return fail(c, 'INVALID_STATE', 'Row cannot be replayed from its current status');
    return c.json({ ok: true, replayed: true });
  });

  // ---- retention ---------------------------------------------------------------------------

  app.post('/retention/run', async (c) => {
    const body = await readJsonBody(c);
    if (!body) return fail(c, 'INVALID_JSON', 'Body must be a JSON object');
    if (body.dry_run !== undefined && typeof body.dry_run !== 'boolean') {
      return fail(c, 'VALIDATION_FAILED', 'Invalid body', { dry_run: 'must be a boolean' });
    }
    // Safe default: a missing flag is a dry run.
    const run = deps.runRetention ?? runRetention;
    const result = await run(c.env, { dryRun: body.dry_run !== false, trigger: 'manual' }, { repos: repos(c), now: nowFn, fetch: doFetch });
    return c.json({ ok: true, ...result });
  });

  // ---- destinations ------------------------------------------------------------------------

  app.get('/destinations', async (c) => {
    const r = repos(c);
    const now = nowFn();
    const items = [];
    for (const d of OUTBOX_DESTINATIONS) items.push(destinationView(await r.destinationState.get(d, now)));
    return c.json({ ok: true, items });
  });

  app.post('/destinations/:destination/pause', async (c) => {
    const dest = c.req.param('destination');
    if (!isDestination(dest)) return fail(c, 'NOT_FOUND', 'Unknown destination');
    if (!PAUSABLE.includes(dest)) return notPausable(c, dest);
    const body = await readJsonBody(c);
    if (!body) return fail(c, 'INVALID_JSON', 'Body must be a JSON object');
    let until: number | null = null;
    if (body.until !== undefined && body.until !== null) {
      const ms = typeof body.until === 'string' ? Date.parse(body.until) : NaN;
      if (Number.isNaN(ms)) return fail(c, 'VALIDATION_FAILED', 'Invalid body', { until: 'must be an ISO date or null' });
      until = ms;
    }
    const r = repos(c);
    await r.destinationState.pause(dest, { now: nowFn(), until, reason: 'manual' });
    return c.json({ ok: true, destination: destinationView(await r.destinationState.get(dest, nowFn())) });
  });

  app.post('/destinations/:destination/resume', async (c) => {
    const dest = c.req.param('destination');
    if (!isDestination(dest)) return fail(c, 'NOT_FOUND', 'Unknown destination');
    if (!PAUSABLE.includes(dest)) return notPausable(c, dest);
    const body = await readJsonBody(c);
    if (!body) return fail(c, 'INVALID_JSON', 'Body must be a JSON object');
    // Optional: after freeing space in Airtable, tell the Worker how many records the base now holds.
    let recordsSynced: number | undefined;
    if (body.records_synced !== undefined) {
      const n = body.records_synced;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
        return fail(c, 'VALIDATION_FAILED', 'Invalid body', { records_synced: 'must be a non-negative integer' });
      }
      recordsSynced = n;
    }
    const r = repos(c);
    await r.destinationState.resume(dest, nowFn(), recordsSynced === undefined ? undefined : { recordsSynced });
    return c.json({ ok: true, destination: destinationView(await r.destinationState.get(dest, nowFn())) });
  });

  // ---- health ------------------------------------------------------------------------------

  /** One-screen operator summary (used by scripts/admin/health.mjs). Counts and timestamps only, no PII. */
  app.get('/health', async (c) => {
    const r = repos(c);
    const now = nowFn();
    const counts = await r.outbox.countByStatus();
    const byStatus: Record<string, number> = {};
    for (const row of counts) byStatus[row.status] = (byStatus[row.status] ?? 0) + row.n;
    const oldest = await r.outbox.oldestPendingAt();
    const states = [];
    for (const d of OUTBOX_DESTINATIONS) states.push(await r.destinationState.get(d, now));
    const airtable = await r.destinationState.get('airtable_sync', now);
    const lastCron = (await r.logs.listRecent({ kind: 'cron_run', trigger_source: 'cron', limit: 1 }))[0];
    const lastRetention = (await r.logs.listRecent({ kind: 'retention', limit: 1 }))[0];
    return c.json({
      ok: true,
      now: iso(now),
      outbox: {
        by_status: byStatus,
        pending: (byStatus.pending ?? 0) + (byStatus.processing ?? 0),
        dead: byStatus.dead ?? 0,
        oldest_pending_age_ms: oldest === null ? null : Math.max(0, now - oldest),
      },
      destinations: states.map((s) => {
        // Same rule the processor uses: a timed pause that has elapsed is no longer a pause.
        const paused = s.pause_reason !== null && (s.paused_until === null || s.paused_until > now);
        return {
          destination: s.destination,
          paused,
          paused_until: paused ? iso(s.paused_until) : null,
          pause_reason: paused ? s.pause_reason : null,
        };
      }),
      airtable: {
        period: airtable.period,
        calls_used: airtable.calls_used,
        call_budget: intVar(c.env.AIRTABLE_MONTHLY_CALL_BUDGET, AIRTABLE_DEFAULTS.monthlyCallBudget),
        records_synced: airtable.records_synced,
        record_cap: intVar(c.env.AIRTABLE_MAX_RECORDS, AIRTABLE_DEFAULTS.maxRecords),
      },
      last_cron_run: lastCron ? { at: iso(lastCron.created_at), outcome: lastCron.outcome, error_code: lastCron.error_code ?? null } : null,
      last_retention_run: lastRetention ? { at: iso(lastRetention.created_at), outcome: lastRetention.outcome } : null,
      alerts_configured: alertConfigured(c.env),
    });
  });

  // ---- stats -------------------------------------------------------------------------------

  app.get('/stats', async (c) => {
    const r = repos(c);
    const now = nowFn();
    const days = parseLimit(c.req.query('days'), 30, 90);
    if (days === null) return fail(c, 'VALIDATION_FAILED', 'Invalid query', { days: 'must be 1-90' });
    const since = now - days * DAY_MS;

    // Leads per day: the repository has no aggregate, so page through listLeads. Capped at 50 pages.
    const perDay = new Map<string, number>();
    let flagged = 0;
    let total = 0;
    let cursor: string | null = null;
    let truncated = false;
    for (let i = 0; i < 50; i++) {
      const page = await r.leadReads.listLeads({ from: since, limit: 200, cursor });
      for (const l of page.items) {
        const day = new Date(l.created_at).toISOString().slice(0, 10);
        perDay.set(day, (perDay.get(day) ?? 0) + 1);
        total++;
        if (l.attorney_represented === 1) flagged++;
      }
      if (page.next_cursor === null) break;
      cursor = page.next_cursor;
      if (i === 49) truncated = true;
    }

    const counts = await r.outbox.countByStatus();
    const byDestination: Record<string, Record<string, number>> = {};
    let dead = 0;
    for (const row of counts) {
      (byDestination[row.destination] ??= {})[row.status] = row.n;
      if (row.status === 'dead') dead += row.n;
    }
    const oldest = await r.outbox.oldestPendingAt();
    const airtable = await r.destinationState.get('airtable_sync', now);
    const steps = await r.funnelEvents.countsByStep({ from: since });

    return c.json({
      ok: true,
      window_days: days,
      leads: {
        total,
        flagged_attorney: flagged,
        per_day: [...perDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, n]) => ({ day, n })),
        truncated,
      },
      outbox: {
        by_destination_status: byDestination,
        dead_count: dead,
        oldest_pending_age_ms: oldest === null ? null : Math.max(0, now - oldest),
      },
      airtable: {
        period: airtable.period,
        calls_used: airtable.calls_used,
        records_synced: airtable.records_synced,
        paused_until: iso(airtable.paused_until),
        pause_reason: airtable.pause_reason,
      },
      funnel_steps: steps,
    });
  });

  return app;
}

/**
 * Erasure's Airtable step (shared helper in integrations/airtable.ts). 2xx and 404 (record already gone) are
 * success; anything else is a failure message (caller answers 502 and deletes nothing).
 */
async function eraseAirtableRecord(
  env: Env,
  recordId: string,
  repos: Repositories,
  doFetch: typeof fetch,
  now: () => number,
): Promise<{ ok: true; alreadyGone: boolean } | { ok: false; message: string }> {
  const r = await deleteAirtableRecord(env, recordId, repos.destinationState, doFetch, now);
  if (r.kind === 'deleted') return { ok: true, alreadyGone: false };
  if (r.kind === 'already_gone') return { ok: true, alreadyGone: true };
  if (r.kind === 'not_configured') return { ok: false, message: 'Airtable record exists but Airtable is not configured for deletion' };
  return { ok: false, message: r.error };
}

/** Mounted at /api/admin by app.ts. Production defaults: D1 repositories, global fetch, Date.now. */
export const adminRoutes = createAdminRoutes();
