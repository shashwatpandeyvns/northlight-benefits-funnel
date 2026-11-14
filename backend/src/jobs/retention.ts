import { createRepositories } from '../db';
import type { Repositories } from '../db/types';
import type { Env } from '../env';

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
}

const DAY_MS = 86_400_000;
const PURGE_BATCH = 500;
const MAX_PURGE_ROUNDS = 20;

function positiveDays(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

/**
 * Called by the daily cron and by POST /api/admin/retention/run.
 * Leads past `purge_after` (set at insert from RETENTION_DAYS) are purged by the repository;
 * execution logs, funnel events and DELIVERED outbox rows older than LOG_RETENTION_DAYS (default 30) are pruned
 * (dead, pending and cancelled rows are kept for the operator).
 * A dry run only counts. Writes one `retention` log row with counts only.
 */
export async function runRetention(
  env: Env,
  options: RetentionOptions,
  deps?: { repos?: Repositories; now?: () => number },
): Promise<RetentionResult> {
  const repos = deps?.repos ?? createRepositories(env.DB);
  const clock = deps?.now ?? Date.now;
  const now = clock();
  const olderThan = now - positiveDays(env.LOG_RETENTION_DAYS, 30) * DAY_MS;
  const action = options.dryRun ? 'retention_dry_run' : 'retention_run';

  try {
    let leads = 0;
    if (options.dryRun) {
      leads = (await repos.leadReads.purgeExpired({ now, dryRun: true, limit: PURGE_BATCH })).leads;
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
      meta: { dry_run: options.dryRun, leads, logs: pruned.logs, events: pruned.events, outbox: pruned.outbox ?? 0 },
      created_at: now,
    });
    return { dry_run: options.dryRun, leads, logs: pruned.logs, events: pruned.events, ...(pruned.outbox === undefined ? {} : { outbox: pruned.outbox }) };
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
