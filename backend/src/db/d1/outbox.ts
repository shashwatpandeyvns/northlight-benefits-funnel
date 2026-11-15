import type { OutboxDestination, OutboxStatus } from '@funnel/shared';
import type { OutboxListFilter, OutboxRepository, OutboxRow, Page } from '../types';
import { chunk, clampLimit, decodeCursor, encodeCursor, placeholders, truncate } from './util';

const REPLAYABLE: readonly OutboxStatus[] = ['dead', 'cancelled', 'pending'];

/**
 * Claim fence for the mark* writes (binds: id, attempts, locked_until). Every claim increments attempts and sets
 * a new lease, so a run whose lease expired cannot overwrite the state written by the run that re-claimed the row.
 */
const FENCE = `id = ? AND status = 'processing' AND attempts = ? AND locked_until IS ?`;

function buildFilter(filter: Omit<OutboxListFilter, 'limit' | 'cursor'>): { where: string[]; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status !== undefined) { where.push('status = ?'); params.push(filter.status); }
  if (filter.destination !== undefined) { where.push('destination = ?'); params.push(filter.destination); }
  if (filter.lead_id !== undefined) { where.push('lead_id = ?'); params.push(filter.lead_id); }
  if (filter.from !== undefined) { where.push('created_at >= ?'); params.push(filter.from); }
  if (filter.to !== undefined) { where.push('created_at <= ?'); params.push(filter.to); }
  return { where, params };
}

export function createOutboxRepository(db: D1Database): OutboxRepository {
  return {
    async claimDue(opts) {
      if (opts.destinations.length === 0 || opts.limit <= 0) return [];
      const leadClause = opts.leadId !== undefined ? 'AND lead_id = ?' : '';
      const params: unknown[] = [opts.now + opts.leaseMs, opts.now, ...opts.destinations];
      if (opts.leadId !== undefined) params.push(opts.leadId);
      params.push(opts.now, opts.now, Math.floor(opts.limit));
      // One statement: select-and-update happen atomically, so two concurrent callers cannot get the same row.
      const res = await db
        .prepare(
          `UPDATE outbox
             SET status = 'processing', attempts = attempts + 1, locked_until = ?, updated_at = ?
           WHERE id IN (
             SELECT id FROM outbox
             WHERE destination IN (${placeholders(opts.destinations.length)}) ${leadClause}
               AND ((status = 'pending' AND next_attempt_at <= ?)
                 OR (status = 'processing' AND (locked_until IS NULL OR locked_until <= ?)))
             ORDER BY next_attempt_at, created_at, id
             LIMIT ?)
           RETURNING *`,
        )
        .bind(...params)
        .all<OutboxRow>();
      return res.results.sort(
        (a, b) => a.next_attempt_at - b.next_attempt_at || a.created_at - b.created_at || a.id.localeCompare(b.id),
      );
    },

    async markDelivered(id, r) {
      const res = await db
        .prepare(
          `UPDATE outbox SET status = 'delivered', delivered_at = ?, locked_until = NULL, last_status_code = ?,
             last_error = NULL, external_ref = COALESCE(?, external_ref), updated_at = ? WHERE ${FENCE}`,
        )
        .bind(r.now, r.statusCode, r.externalRef ?? null, r.now, id, r.claim.attempts, r.claim.locked_until)
        .run();
      return res.meta.changes > 0;
    },

    async markRetry(id, r) {
      const res = await db
        .prepare(
          `UPDATE outbox SET status = 'pending', next_attempt_at = ?, locked_until = NULL, last_status_code = ?,
             last_error = ?, updated_at = ? WHERE ${FENCE}`,
        )
        .bind(r.nextAttemptAt, r.statusCode, truncate(r.error), r.now, id, r.claim.attempts, r.claim.locked_until)
        .run();
      return res.meta.changes > 0;
    },

    async markDead(id, r) {
      const res = await db
        .prepare(
          `UPDATE outbox SET status = 'dead', locked_until = NULL, last_status_code = ?, last_error = ?, updated_at = ?
           WHERE ${FENCE}`,
        )
        .bind(r.statusCode, truncate(r.error), r.now, id, r.claim.attempts, r.claim.locked_until)
        .run();
      return res.meta.changes > 0;
    },

    async markCancelled(id, r) {
      const res = await db
        .prepare(`UPDATE outbox SET status = 'cancelled', locked_until = NULL, last_error = ?, updated_at = ? WHERE ${FENCE}`)
        .bind(truncate(r.reason), r.now, id, r.claim.attempts, r.claim.locked_until)
        .run();
      return res.meta.changes > 0;
    },

    async defer(rows, r) {
      // Same fence as the mark* writes: a stale run must not hand back a row (and its attempt) that another run
      // has re-claimed since.
      let applied = 0;
      for (const part of chunk(rows, 30)) {
        const results = await db.batch(
          part.map((row) =>
            db
              .prepare(
                `UPDATE outbox SET status = 'pending', next_attempt_at = ?, locked_until = NULL,
                   attempts = MAX(attempts - 1, 0), updated_at = ?
                 WHERE ${FENCE}`,
              )
              .bind(r.nextAttemptAt, r.now, row.id, row.attempts, row.locked_until),
          ),
        );
        for (const res of results) applied += res.meta.changes > 0 ? 1 : 0;
      }
      return applied;
    },

    async replay(id, opts) {
      const row = await db.prepare('SELECT status FROM outbox WHERE id = ?').bind(id).first<{ status: OutboxStatus }>();
      if (!row) return 'not_found';
      const allowed = REPLAYABLE.includes(row.status) || (opts.force && row.status === 'delivered');
      if (!allowed) return 'invalid_state';
      const res = await db
        .prepare(
          `UPDATE outbox SET status = 'pending', attempts = 0, next_attempt_at = ?, locked_until = NULL,
             delivered_at = NULL, replay_count = replay_count + 1, updated_at = ?
           WHERE id = ? AND status = ?`,
        )
        .bind(opts.now, opts.now, id, row.status)
        .run();
      // A concurrent claim between the read and the update leaves the row untouched.
      return res.meta.changes > 0 ? 'replayed' : 'invalid_state';
    },

    async replayMany(filter, now) {
      const statuses: OutboxStatus[] =
        filter.status === undefined ? ['dead', 'cancelled'] : REPLAYABLE.includes(filter.status) ? [filter.status] : [];
      if (statuses.length === 0) return 0;
      const { where, params } = buildFilter({ ...filter, status: undefined });
      where.push(`status IN (${placeholders(statuses.length)})`);
      params.push(...statuses);
      const res = await db
        .prepare(
          `UPDATE outbox SET status = 'pending', attempts = 0, next_attempt_at = ?, locked_until = NULL,
             delivered_at = NULL, replay_count = replay_count + 1, updated_at = ?
           WHERE id IN (SELECT id FROM outbox WHERE ${where.join(' AND ')} ORDER BY created_at, id LIMIT ?)`,
        )
        .bind(now, now, ...params, clampLimit(filter.limit, 1000))
        .run();
      return res.meta.changes;
    },

    async list(filter): Promise<Page<OutboxRow>> {
      const { where, params } = buildFilter(filter);
      const cur = decodeCursor(filter.cursor);
      if (cur) {
        where.push('(created_at < ? OR (created_at = ? AND id < ?))');
        params.push(cur.createdAt, cur.createdAt, cur.id);
      }
      const limit = clampLimit(filter.limit);
      const res = await db
        .prepare(
          `SELECT * FROM outbox ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .bind(...params, limit + 1)
        .all<OutboxRow>();
      const items = res.results.slice(0, limit);
      const last = items[items.length - 1];
      const more = res.results.length > limit && last !== undefined;
      return { items, next_cursor: more ? encodeCursor(last.created_at, last.id) : null };
    },

    async countByStatus() {
      const res = await db
        .prepare('SELECT destination, status, COUNT(*) AS n FROM outbox GROUP BY destination, status ORDER BY destination, status')
        .all<{ destination: OutboxDestination; status: OutboxStatus; n: number }>();
      return res.results;
    },

    async oldestPendingAt() {
      const row = await db
        .prepare(`SELECT MIN(created_at) AS t FROM outbox WHERE status = 'pending'`)
        .first<{ t: number | null }>();
      return row?.t ?? null;
    },
  };
}
