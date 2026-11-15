import { AIRTABLE_DEFAULTS } from '@funnel/shared';
import { createRepositories } from '../db';
import type { ExpiredLead, ExpiredLeadCursor, Repositories } from '../db/types';
import type { Env } from '../env';
import { deleteAirtableRecord, isAirtableConfigured } from '../integrations/airtable';
import { intVar } from '../lib/settings';

export interface RetentionOptions {
  dryRun: boolean;
  trigger: 'cron' | 'manual';
}

export interface RetentionResult {
  dry_run: boolean;
  leads: number;
  logs: number;
  events: number;
  /** Delivered outbox rows older than LOG_RETENTION_DAYS. */
  outbox?: number;
  /** Present when the Airtable mirror is configured and this was not a dry run. */
  airtable?: {
    /** Mirrored records removed (2xx) or found already gone (404) before the lead was anonymized. */
    deleted: number;
    /** Expired leads left un-anonymized this run because their Airtable record could not be removed yet. */
    deferred: number;
  };
}

const DAY_MS = 86_400_000;
const PURGE_BATCH = 500;
const MAX_PURGE_ROUNDS = 20;
/**
 * Airtable DELETE calls per retention run. The daily cron shares one invocation (50 subrequests on Workers Free) with
 * the outbox processor, and each call counts against the monthly Airtable budget. Leads beyond this wait for the
 * next run, still un-anonymized.
 */
export const AIRTABLE_DELETES_PER_RUN = 10;

function positiveDays(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

type AirtableGate = { purge: true; deleted: boolean; note?: string } | { purge: false; reason: string; status?: number | null };

interface AirtableRun {
  env: Env;
  repos: Repositories;
  fetch: typeof fetch;
  clock: () => number;
  budget: number;
  callsLeft: number;
  /** Set once a run-wide reason (budget, pause, 429) stops further deletes this run. */
  blocked: string | null;
}

/** Decides, and if needed performs, the Airtable step for one expired lead. */
async function airtableGate(run: AirtableRun, lead: ExpiredLead): Promise<AirtableGate> {
  // A sync in flight may be creating the record right now; its record id is not known until it finishes.
  if (lead.airtable.some((o) => o.status === 'processing')) return { purge: false, reason: 'airtable_sync_in_progress' };
  const ref = lead.airtable.find((o) => o.external_ref)?.external_ref ?? null;
  if (!ref) {
    // Never mirrored (pending/cancelled/dead rows are removed with the purge), or mirrored without a record id.
    if (lead.airtable.some((o) => o.status === 'delivered')) return { purge: true, deleted: false, note: 'airtable_record_id_unknown' };
    return { purge: true, deleted: false };
  }
  if (run.blocked) return { purge: false, reason: run.blocked };
  if (run.callsLeft <= 0) {
    run.blocked = 'airtable_run_limit';
    return { purge: false, reason: run.blocked };
  }
  const now = run.clock();
  const state = await run.repos.destinationState.get('airtable_sync', now);
  const paused = state.pause_reason !== null && (state.paused_until === null || state.paused_until > now);
  // record_cap does not stop deletes: deleting frees space in the base.
  if (paused && state.pause_reason !== 'record_cap') {
    run.blocked = 'airtable_paused';
    return { purge: false, reason: run.blocked };
  }
  if (state.calls_used >= run.budget) {
    run.blocked = 'airtable_budget';
    return { purge: false, reason: run.blocked };
  }
  run.callsLeft--;
  const r = await deleteAirtableRecord(run.env, ref, run.repos.destinationState, run.fetch, run.clock);
  if (r.kind === 'deleted' || r.kind === 'already_gone') return { purge: true, deleted: true };
  if (r.kind === 'not_configured') return { purge: false, reason: 'airtable_not_configured' };
  if (r.rateLimited) run.blocked = 'airtable_rate_limited';
  return { purge: false, reason: r.rateLimited ? 'airtable_rate_limited' : 'airtable_delete_failed', status: r.status };
}

async function safeLog(repos: Repositories, entry: Parameters<Repositories['logs']['append']>[0]): Promise<void> {
  try {
    await repos.logs.append(entry);
  } catch {
    // Logging must not stop retention.
  }
}

/**
 * Airtable-aware purge: before a lead is anonymized its mirrored Airtable record (record id from the airtable_sync
 * outbox row's external_ref) is deleted; a 404 counts as already deleted. If the delete fails, the lead stays
 * un-anonymized for the next run and a reason code (never PII) is logged. The airtable_sync rows of every anonymized
 * lead are removed in the same batch as the anonymization.
 */
async function purgeWithAirtable(
  run: AirtableRun,
  trigger: RetentionOptions['trigger'],
  now: number,
): Promise<{ leads: number; deleted: number; deferred: number }> {
  let leads = 0;
  let deleted = 0;
  let deferred = 0;
  let after: ExpiredLeadCursor | null = null;
  for (let i = 0; i < MAX_PURGE_ROUNDS; i++) {
    const batch = await run.repos.leadReads.listExpired({ now, limit: PURGE_BATCH, after });
    if (batch.length === 0) break;
    const last = batch[batch.length - 1]!;
    after = { purge_after: last.purge_after, id: last.id };
    const ok: string[] = [];
    for (const lead of batch) {
      const gate = await airtableGate(run, lead);
      if (gate.purge) {
        ok.push(lead.id);
        if (gate.deleted) deleted++;
        if (gate.note) {
          await safeLog(run.repos, {
            kind: 'retention', trigger_source: trigger, lead_id: lead.id, destination: 'airtable_sync',
            action: 'retention_airtable_delete', outcome: 'skipped', error_code: gate.note, created_at: run.clock(),
          });
        }
        continue;
      }
      deferred++;
      // One row per failed delete; run-wide blocks (budget, pause, run limit) are counted in the summary row instead.
      if (gate.reason === 'airtable_delete_failed' || gate.reason === 'airtable_rate_limited' || gate.reason === 'airtable_sync_in_progress') {
        await safeLog(run.repos, {
          kind: 'retention', trigger_source: trigger, lead_id: lead.id, destination: 'airtable_sync',
          action: 'retention_airtable_delete', outcome: 'error', http_status: gate.status ?? null, error_code: gate.reason,
          created_at: run.clock(),
        });
      }
    }
    if (ok.length > 0) {
      leads += (await run.repos.leadReads.purgeExpired({ now, dryRun: false, limit: ok.length, leadIds: ok })).leads;
    }
    if (batch.length < PURGE_BATCH) break;
  }
  if (run.blocked && run.blocked !== 'airtable_rate_limited') {
    await safeLog(run.repos, {
      kind: 'retention', trigger_source: trigger, destination: 'airtable_sync', action: 'retention_airtable_delete',
      outcome: 'paused', error_code: run.blocked, created_at: run.clock(), meta: { deferred },
    });
  }
  return { leads, deleted, deferred };
}

/**
 * Called by the daily cron and by POST /api/admin/retention/run.
 * Leads past `purge_after` (set at insert from RETENTION_DAYS) are anonymized. When the Airtable mirror is configured,
 * each lead's mirrored record is deleted first (see purgeWithAirtable); otherwise the repository purges directly.
 * Execution logs, funnel events and DELIVERED outbox rows older than LOG_RETENTION_DAYS (default 30) are pruned
 * (dead, pending and cancelled rows are kept for the operator; airtable_sync rows are kept for the life of the lead
 * because erasure needs the Airtable record id they hold).
 * A dry run only counts and makes no Airtable call. Writes one `retention` log row with counts only.
 */
export async function runRetention(
  env: Env,
  options: RetentionOptions,
  deps?: { repos?: Repositories; now?: () => number; fetch?: typeof fetch },
): Promise<RetentionResult> {
  const repos = deps?.repos ?? createRepositories(env.DB);
  const clock = deps?.now ?? Date.now;
  const now = clock();
  const olderThan = now - positiveDays(env.LOG_RETENTION_DAYS, 30) * DAY_MS;
  const action = options.dryRun ? 'retention_dry_run' : 'retention_run';

  try {
    let leads = 0;
    let airtable: RetentionResult['airtable'];
    if (options.dryRun) {
      leads = (await repos.leadReads.purgeExpired({ now, dryRun: true, limit: PURGE_BATCH })).leads;
    } else if (isAirtableConfigured(env)) {
      const run: AirtableRun = {
        env,
        repos,
        fetch: deps?.fetch ?? ((input, init) => fetch(input, init)),
        clock,
        budget: intVar(env.AIRTABLE_MONTHLY_CALL_BUDGET, AIRTABLE_DEFAULTS.monthlyCallBudget),
        callsLeft: AIRTABLE_DELETES_PER_RUN,
        blocked: null,
      };
      const r = await purgeWithAirtable(run, options.trigger, now);
      leads = r.leads;
      airtable = { deleted: r.deleted, deferred: r.deferred };
    } else {
      for (let i = 0; i < MAX_PURGE_ROUNDS; i++) {
        const r = await repos.leadReads.purgeExpired({ now, dryRun: false, limit: PURGE_BATCH });
        leads += r.leads;
        if (r.leads < PURGE_BATCH) break;
      }
    }
    const pruned = await repos.leadReads.pruneLogsAndEvents({ olderThan, dryRun: options.dryRun });
    await repos.logs.append({
      kind: 'retention',
      trigger_source: options.trigger,
      action,
      outcome: 'success',
      duration_ms: clock() - now,
      meta: {
        dry_run: options.dryRun,
        leads,
        logs: pruned.logs,
        events: pruned.events,
        outbox: pruned.outbox ?? 0,
        ...(airtable ? { airtable_deleted: airtable.deleted, airtable_deferred: airtable.deferred } : {}),
      },
      created_at: now,
    });
    return {
      dry_run: options.dryRun,
      leads,
      logs: pruned.logs,
      events: pruned.events,
      ...(pruned.outbox === undefined ? {} : { outbox: pruned.outbox }),
      ...(airtable ? { airtable } : {}),
    };
  } catch (err) {
    try {
      await repos.logs.append({
        kind: 'retention',
        trigger_source: options.trigger,
        action,
        outcome: 'error',
        error_code: err instanceof Error ? err.name : 'UNKNOWN',
        created_at: now,
      });
    } catch {
      // Nothing more to do.
    }
    throw err;
  }
}
