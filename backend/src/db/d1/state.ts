import type { FunnelEventName, OutboxDestination } from '@funnel/shared';
import type {
  DestinationStateRepository,
  DestinationStateRow,
  FunnelEventRepository,
  LogRepository,
  NewExecutionLog,
} from '../types';
import { chunk, clampLimit, truncate, utcPeriod } from './util';

export function createDestinationStateRepository(db: D1Database): DestinationStateRepository {
  async function ensure(destination: OutboxDestination, now: number): Promise<DestinationStateRow> {
    const period = utcPeriod(now);
    await db
      .prepare(
        `INSERT OR IGNORE INTO destination_state (destination, period, calls_used, records_synced, consecutive_429, updated_at)
         VALUES (?, ?, 0, 0, 0, ?)`,
      )
      .bind(destination, period, now)
      .run();
    // Month rollover: counters reset, a monthly_quota pause ends. records_synced is a per-base total and is kept.
    await db
      .prepare(
        `UPDATE destination_state
           SET period = ?, calls_used = 0, consecutive_429 = 0,
               paused_until = CASE WHEN pause_reason = 'monthly_quota' THEN NULL ELSE paused_until END,
               pause_reason = CASE WHEN pause_reason = 'monthly_quota' THEN NULL ELSE pause_reason END,
               updated_at = ?
         WHERE destination = ? AND period < ?`,
      )
      .bind(period, now, destination, period)
      .run();
    // A timed pause (rate_limit, or a manual pause with an end) that has elapsed is over. record_cap and open-ended
    // manual pauses have paused_until NULL and stay until resume.
    await db
      .prepare(
        `UPDATE destination_state SET paused_until = NULL, pause_reason = NULL, updated_at = ?
         WHERE destination = ? AND paused_until IS NOT NULL AND paused_until <= ?`,
      )
      .bind(now, destination, now)
      .run();
    const row = await db
      .prepare('SELECT * FROM destination_state WHERE destination = ?')
      .bind(destination)
      .first<DestinationStateRow>();
    if (!row) throw new Error('destination_state row missing after upsert');
    return row;
  }

  return {
    get: ensure,

    async recordCallStarted(destination, now) {
      await ensure(destination, now);
      const row = await db
        .prepare(
          `UPDATE destination_state SET calls_used = calls_used + 1, last_call_at = ?, updated_at = ?
           WHERE destination = ? RETURNING *`,
        )
        .bind(now, now, destination)
        .first<DestinationStateRow>();
      if (!row) throw new Error('destination_state row missing');
      return row;
    },

    async recordCallResult(destination, r) {
      await ensure(destination, r.now);
      const row = await db
        .prepare(
          `UPDATE destination_state
             SET consecutive_429 = CASE WHEN ? = 1 THEN consecutive_429 + 1 ELSE 0 END,
                 records_synced = MAX(0, records_synced + ? - ?), updated_at = ?
           WHERE destination = ? RETURNING *`,
        )
        .bind(
          r.got429 ? 1 : 0,
          Math.max(0, Math.floor(r.recordsCreated)),
          Math.max(0, Math.floor(r.recordsDeleted ?? 0)),
          r.now,
          destination,
        )
        .first<DestinationStateRow>();
      if (!row) throw new Error('destination_state row missing');
      return row;
    },

    async pause(destination, p) {
      await ensure(destination, p.now);
      await db
        .prepare('UPDATE destination_state SET paused_until = ?, pause_reason = ?, updated_at = ? WHERE destination = ?')
        .bind(p.until, p.reason, p.now, destination)
        .run();
    },

    async resume(destination, now, opts) {
      await ensure(destination, now);
      await db
        .prepare(
          `UPDATE destination_state SET paused_until = NULL, pause_reason = NULL, consecutive_429 = 0,
             records_synced = COALESCE(?, records_synced), updated_at = ?
           WHERE destination = ?`,
        )
        .bind(opts?.recordsSynced === undefined ? null : Math.max(0, Math.floor(opts.recordsSynced)), now, destination)
        .run();
      // Rows deferred by an earlier pause/429 must become due again, or the next run claims nothing.
      await db
        .prepare(
          `UPDATE outbox SET next_attempt_at = ?, updated_at = ?
           WHERE destination = ? AND status = 'pending' AND next_attempt_at > ?`,
        )
        .bind(now, now, destination, now)
        .run();
    },
  };
}

interface LogDbRow {
  id: number;
  kind: NewExecutionLog['kind'];
  run_id: string | null;
  trigger_source: NewExecutionLog['trigger_source'];
  outbox_id: string | null;
  lead_id: string | null;
  destination: string | null;
  action: string | null;
  attempt: number | null;
  outcome: NewExecutionLog['outcome'];
  http_status: number | null;
  duration_ms: number | null;
  error_code: string | null;
  message: string | null;
  meta_json: string | null;
  created_at: number;
}

export function createLogRepository(db: D1Database): LogRepository {
  return {
    async append(e) {
      await db
        .prepare(
          `INSERT INTO execution_logs (kind, run_id, trigger_source, outbox_id, lead_id, destination, action, attempt,
             outcome, http_status, duration_ms, error_code, message, meta_json, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          e.kind, e.run_id ?? null, e.trigger_source ?? null, e.outbox_id ?? null, e.lead_id ?? null,
          e.destination ?? null, e.action ?? null, e.attempt ?? null, e.outcome, e.http_status ?? null,
          e.duration_ms ?? null, e.error_code ?? null, truncate(e.message ?? null, 500),
          e.meta ? JSON.stringify(e.meta) : null, e.created_at,
        )
        .run();
    },

    async listRecent(filter) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter.kind !== undefined) { where.push('kind = ?'); params.push(filter.kind); }
      if (filter.outbox_id !== undefined) { where.push('outbox_id = ?'); params.push(filter.outbox_id); }
      if (filter.trigger_source !== undefined) { where.push('trigger_source = ?'); params.push(filter.trigger_source); }
      const res = await db
        .prepare(`SELECT * FROM execution_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`)
        .bind(...params, clampLimit(filter.limit))
        .all<LogDbRow>();
      return res.results.map((r) => ({
        id: r.id,
        kind: r.kind,
        run_id: r.run_id,
        trigger_source: r.trigger_source,
        outbox_id: r.outbox_id,
        lead_id: r.lead_id,
        destination: r.destination,
        action: r.action,
        attempt: r.attempt,
        outcome: r.outcome,
        http_status: r.http_status,
        duration_ms: r.duration_ms,
        error_code: r.error_code,
        message: r.message,
        meta: r.meta_json ? (JSON.parse(r.meta_json) as Record<string, unknown>) : null,
        created_at: r.created_at,
      }));
    },
  };
}

export function createFunnelEventRepository(db: D1Database): FunnelEventRepository {
  return {
    async insertMany(events) {
      for (const part of chunk(events, 50)) {
        await db.batch(
          part.map((e) =>
            db
              .prepare(
                `INSERT INTO funnel_events (session_id, funnel_id, funnel_version, variant, name, step_key, step_index,
                   occurred_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
              )
              .bind(e.session_id, e.funnel_id, e.funnel_version, e.variant, e.name, e.step_key, e.step_index,
                e.occurred_at, e.created_at),
          ),
        );
      }
    },

    async countsByStep(filter) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter.from !== undefined) { where.push('created_at >= ?'); params.push(filter.from); }
      if (filter.to !== undefined) { where.push('created_at <= ?'); params.push(filter.to); }
      const res = await db
        .prepare(
          `SELECT variant, name, step_key, COUNT(*) AS n FROM funnel_events
           ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           GROUP BY variant, name, step_key ORDER BY variant, name, step_key`,
        )
        .bind(...params)
        .all<{ variant: string | null; name: FunnelEventName; step_key: string | null; n: number }>();
      return res.results;
    },
  };
}
