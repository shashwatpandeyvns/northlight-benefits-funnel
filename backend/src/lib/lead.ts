import {
  START_QUESTION_KEY,
  deriveLeadFlags,
  eventIdFromIdempotencyKey,
  normalizeContact,
} from '@funnel/shared';
import type { AnswerMap, ConsentDefinition, LeadSubmission, OutboxDestination } from '@funnel/shared';
import type { LeadRow, NewLeadBundle } from '../db/types';
import { canonicalJson, hmacSha256Hex, sha256Hex } from './crypto';
import { DAY_MS } from './settings';
import type { LeadSettings } from './settings';

export const OUTBOX_EVENT_TYPE = 'lead.created';
const MAX_UA = 512;

/** SHA-256 of the canonical JSON of the validated body, minus the fields that change between retries. */
export async function computeRequestHash(body: LeadSubmission): Promise<string> {
  const { turnstile_token: _token, client, ...rest } = body;
  void _token;
  const { submitted_at: _submittedAt, ...clientRest } = client;
  void _submittedAt;
  return sha256Hex(canonicalJson({ ...rest, client: clientRest }));
}

export async function computeDedupeKey(pepper: string, funnelId: string, email: string, phoneE164: string): Promise<string> {
  return hmacSha256Hex(pepper, `${funnelId}|${email}|${phoneE164}`);
}

export async function computeIpHash(pepper: string, ip: string): Promise<string> {
  return hmacSha256Hex(pepper, `ip|${ip}`);
}

export interface BuildLeadInput {
  body: LeadSubmission;
  answers: AnswerMap;
  idempotencyKey: string;
  requestHash: string;
  dedupeKey: string;
  ipHash: string | null;
  ip: string | null;
  userAgent: string | null;
  spamCheck: LeadRow['spam_check'];
  resolvedConsents: readonly ConsentDefinition[];
  settings: LeadSettings;
  now: number;
}

export async function buildLeadBundle(input: BuildLeadInput): Promise<NewLeadBundle> {
  const { body, now, settings } = input;
  const contact = normalizeContact(body.contact);
  const flags = deriveLeadFlags(input.answers);
  const leadId = crypto.randomUUID();
  const ua = input.userAgent ? input.userAgent.slice(0, MAX_UA) : null;

  const answers = [
    { question_key: START_QUESTION_KEY as string, answer_value: body.start.answer as string, step_index: 0 },
    ...body.answers.map((a, i) => ({ question_key: a.question_id as string, answer_value: a.value, step_index: i + 1 })),
  ];

  const consents = await Promise.all(
    input.resolvedConsents.map(async (def) => ({
      id: crypto.randomUUID(),
      consent_type: def.type as string,
      granted: 1,
      text_version: def.version,
      consent_text: def.text,
      text_sha256: await sha256Hex(def.text),
      page_url: body.client.page_url,
      ip_address: input.ip,
      user_agent: ua,
      granted_at: now,
    })),
  );

  const a = body.attribution;
  const destinations: OutboxDestination[] = [];
  if (settings.airtableEnabled) destinations.push('airtable_sync');
  if (settings.metaEnabled) destinations.push('meta_capi');
  if (settings.webhookEnabled) destinations.push('webhook');
  const eventId = eventIdFromIdempotencyKey(input.idempotencyKey);

  return {
    lead: {
      id: leadId,
      idempotency_key: input.idempotencyKey,
      request_hash: input.requestHash,
      dedupe_key: input.dedupeKey,
      funnel_id: body.funnel_id,
      funnel_version: body.funnel_version,
      variant: body.variant,
      age_gate_threshold: body.start.age_threshold,
      qualification_status: 'unknown',
      attorney_represented: flags.attorneyRepresented ? 1 : 0,
      first_name: contact.first_name,
      last_name: contact.last_name,
      email: contact.email,
      phone_e164: contact.phone_e164,
      spam_check: input.spamCheck,
      ip_hash: input.ipHash,
      created_at: now,
      purge_after: now + settings.retentionDays * DAY_MS,
    },
    answers,
    consents,
    attribution: {
      utm_source: a.utm_source ?? null,
      utm_medium: a.utm_medium ?? null,
      utm_campaign: a.utm_campaign ?? null,
      utm_content: a.utm_content ?? null,
      utm_term: a.utm_term ?? null,
      fbclid: a.fbclid ?? null,
      gclid: a.gclid ?? null,
      fbp: a.fbp ?? null,
      fbc: a.fbc ?? null,
      landing_url: a.landing_url ?? null,
      referrer: a.referrer ?? null,
      user_agent: ua,
    },
    outbox: destinations.map((destination) => ({
      id: crypto.randomUUID(),
      destination,
      event_type: OUTBOX_EVENT_TYPE,
      event_id: eventId,
      dedupe_key: `${destination}:${OUTBOX_EVENT_TYPE}:${leadId}`,
      next_attempt_at: now,
      max_attempts: settings.maxAttempts,
    })),
  };
}
