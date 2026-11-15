/**
 * Airtable mirror sender (ARCHITECTURE 4a). One PATCH upsert per cron run, up to 10 records.
 * Reads only AirtableLeadView; this module never touches lead_answers.
 * UNVERIFIED against live Airtable: upsert semantics and the monthly-limit 429 body.
 */
import { AIRTABLE_FIELDS, AIRTABLE_LIMITS, AIRTABLE_MERGE_FIELD, type AirtableLeadFields } from '@funnel/shared';
import type { AirtableLeadView, DestinationStateRepository } from '../db/types';
import type { Env } from '../env';
import { classifyTransportFailure, readBodyText, timedFetch, type FetchLike, type SendResult } from './common';

export const DEFAULT_AIRTABLE_API_BASE = 'https://api.airtable.com';
export const AIRTABLE_BATCH_MAX = AIRTABLE_LIMITS.recordsPerRequest;

export function isAirtableConfigured(env: Env): boolean {
  return env.AIRTABLE_ENABLED === 'true' && !!env.AIRTABLE_BASE_ID && !!env.AIRTABLE_TABLE && !!env.AIRTABLE_TOKEN;
}

/**
 * UNVERIFIED GUESS: decides whether a 429 body means the monthly API limit rather than the per-second one.
 * Kept in one place so it can be corrected once the real body is known.
 */
export function isMonthlyLimitBody(body: string): boolean {
  return /monthly|billing_limit|API_LIMIT_EXCEEDED|plan limit/i.test(body);
}

const iso = (ms: number | null): string | null => (typeof ms === 'number' ? new Date(ms).toISOString() : null);

export function toAirtableFields(v: AirtableLeadView): AirtableLeadFields {
  return {
    lead_id: v.lead_id,
    created_at: iso(v.created_at),
    first_name: v.first_name,
    last_name: v.last_name,
    email: v.email,
    phone: v.phone_e164,
    attorney_flag: v.attorney_represented === 1,
    variant: v.variant,
    utm_source: v.utm_source,
    utm_medium: v.utm_medium,
    utm_campaign: v.utm_campaign,
    utm_content: v.utm_content,
    utm_term: v.utm_term,
    consent_version: v.consent_version,
    consent_at: iso(v.consent_at),
  };
}

export function buildAirtableBody(views: readonly AirtableLeadView[]) {
  return {
    performUpsert: { fieldsToMergeOn: [AIRTABLE_MERGE_FIELD] },
    records: views.slice(0, AIRTABLE_BATCH_MAX).map((v) => {
      const all = toAirtableFields(v);
      const fields: Partial<AirtableLeadFields> = {};
      for (const k of AIRTABLE_FIELDS) fields[k] = all[k];
      return { fields };
    }),
  };
}

export const AIRTABLE_DELETE_TIMEOUT_MS = 10_000;

export type AirtableDeleteResult =
  /** 2xx: the record was removed now. records_synced was decremented. */
  | { kind: 'deleted'; status: number }
  /** 404: the record is already gone (deleted by hand or by an earlier run). Treated as success. */
  | { kind: 'already_gone'; status: 404 }
  | { kind: 'not_configured' }
  /** Network, timeout or any other non-2xx. `status` null for network/timeout. */
  | { kind: 'failed'; status: number | null; rateLimited: boolean; error: string };

/**
 * One Airtable DELETE for a mirrored record, shared by erasure (DELETE /api/admin/leads/:id) and the retention purge.
 * The call is counted in destination_state before it is made, like the sync does. A 2xx decrements records_synced
 * (never below 0) so the record-cap guard does not drift. A 404 counts as success: the record is already gone.
 * UNVERIFIED against live Airtable: a wrong base or table also answers 404, so a misconfigured base would make
 * deletions look successful; check AIRTABLE_BASE_ID and AIRTABLE_TABLE when erasures report already_deleted.
 */
export async function deleteAirtableRecord(
  env: Env,
  recordId: string,
  state: DestinationStateRepository,
  f: typeof fetch,
  now: () => number,
): Promise<AirtableDeleteResult> {
  const base = env.AIRTABLE_BASE_ID;
  const table = env.AIRTABLE_TABLE;
  const token = env.AIRTABLE_TOKEN;
  if (!recordId || !base || !table || !token) return { kind: 'not_configured' };
  const apiBase = (env.AIRTABLE_API_BASE || DEFAULT_AIRTABLE_API_BASE).replace(/\/+$/, '');
  await state.recordCallStarted('airtable_sync', now());
  let status: number;
  try {
    const res = await f(`${apiBase}/v0/${encodeURIComponent(base)}/${encodeURIComponent(table)}/${encodeURIComponent(recordId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(AIRTABLE_DELETE_TIMEOUT_MS),
    });
    status = res.status;
  } catch {
    await state.recordCallResult('airtable_sync', { now: now(), got429: false, recordsCreated: 0 });
    return { kind: 'failed', status: null, rateLimited: false, error: 'Airtable delete request failed (network or timeout)' };
  }
  const ok = status >= 200 && status < 300;
  await state.recordCallResult('airtable_sync', { now: now(), got429: status === 429, recordsCreated: 0, recordsDeleted: ok ? 1 : 0 });
  if (ok) return { kind: 'deleted', status };
  if (status === 404) return { kind: 'already_gone', status: 404 };
  return { kind: 'failed', status, rateLimited: status === 429, error: `Airtable delete returned HTTP ${status}` };
}

export type AirtableBatchResult =
  | { kind: 'ok'; status: number; refs: Map<string, string>; createdCount: number }
  | Exclude<SendResult, { kind: 'ok' }>;

export async function sendAirtableBatch(
  env: Env,
  views: readonly AirtableLeadView[],
  f: FetchLike,
): Promise<AirtableBatchResult> {
  const base = (env.AIRTABLE_API_BASE || DEFAULT_AIRTABLE_API_BASE).replace(/\/+$/, '');
  const url = `${base}/v0/${encodeURIComponent(env.AIRTABLE_BASE_ID ?? '')}/${encodeURIComponent(env.AIRTABLE_TABLE ?? '')}`;
  const r = await timedFetch(f, url, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${env.AIRTABLE_TOKEN ?? ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildAirtableBody(views)),
  });
  if (!r.ok) return classifyTransportFailure(r.timeout);
  const res = r.res;
  if (res.status >= 200 && res.status < 300) {
    const refs = new Map<string, string>();
    let createdCount = views.length;
    try {
      const json = (await res.json()) as {
        records?: Array<{ id?: unknown; fields?: { lead_id?: unknown } }>;
        createdRecords?: unknown[];
      };
      for (const rec of json.records ?? []) {
        if (typeof rec.id === 'string' && typeof rec.fields?.lead_id === 'string') refs.set(rec.fields.lead_id, rec.id);
      }
      if (Array.isArray(json.createdRecords)) createdCount = json.createdRecords.length;
    } catch {
      // Body unreadable: rows are still delivered, just without a record id.
    }
    return { kind: 'ok', status: res.status, refs, createdCount };
  }
  const body = await readBodyText(res);
  if (res.status === 429) return { kind: 'rate_limited', status: 429, error: 'HTTP 429', monthly: isMonthlyLimitBody(body) };
  // Only a short HTTP code is stored: Airtable error text may echo field values.
  const error = `HTTP ${res.status}`;
  if (res.status === 408 || res.status >= 500) return { kind: 'retry', status: res.status, error };
  return { kind: 'dead', status: res.status, error };
}
