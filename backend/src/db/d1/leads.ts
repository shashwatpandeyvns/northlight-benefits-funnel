import type {
  AirtableLeadView,
  AttributionRow,
  ConsentRow,
  ExpiredLead,
  InsertLeadResult,
  LeadAnswerRow,
  LeadDetail,
  LeadListFilter,
  LeadReadRepository,
  LeadRepository,
  LeadRow,
  MetaLeadView,
  NewLeadBundle,
  OutboxRow,
  Page,
} from '../types';
import { MAX_IN_PARAMS, chunk, clampLimit, decodeCursor, encodeCursor, isUniqueViolation, placeholders } from './util';

export function createLeadRepository(db: D1Database): LeadRepository {
  return {
    async insertLeadBundle(bundle: NewLeadBundle): Promise<InsertLeadResult> {
      const { lead } = bundle;
      const stmts: D1PreparedStatement[] = [
        db
          .prepare(
            `INSERT INTO leads (id, idempotency_key, request_hash, dedupe_key, funnel_id, funnel_version, variant,
               age_gate_threshold, qualification_status, attorney_represented, first_name, last_name, email, phone_e164,
               spam_check, ip_hash, duplicate_count, last_duplicate_at, created_at, updated_at, purge_after, anonymized_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,NULL,?,?,?,NULL)`,
          )
          .bind(
            lead.id, lead.idempotency_key, lead.request_hash, lead.dedupe_key, lead.funnel_id, lead.funnel_version,
            lead.variant, lead.age_gate_threshold, lead.qualification_status, lead.attorney_represented,
            lead.first_name, lead.last_name, lead.email, lead.phone_e164, lead.spam_check, lead.ip_hash,
            lead.created_at, lead.created_at, lead.purge_after,
          ),
      ];
      for (const a of bundle.answers) {
        stmts.push(
          db
            .prepare('INSERT INTO lead_answers (lead_id, question_key, answer_value, step_index, created_at) VALUES (?,?,?,?,?)')
            .bind(lead.id, a.question_key, a.answer_value, a.step_index, lead.created_at),
        );
      }
      for (const c of bundle.consents) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO consents (id, lead_id, consent_type, granted, text_version, consent_text, text_sha256,
                 page_url, ip_address, user_agent, granted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            )
            .bind(c.id, lead.id, c.consent_type, c.granted, c.text_version, c.consent_text, c.text_sha256, c.page_url,
              c.ip_address, c.user_agent, c.granted_at),
        );
      }
      const at = bundle.attribution;
      stmts.push(
        db
          .prepare(
            `INSERT INTO attribution (lead_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid,
               fbp, fbc, landing_url, referrer, user_agent, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(lead.id, at.utm_source, at.utm_medium, at.utm_campaign, at.utm_content, at.utm_term, at.fbclid, at.gclid,
            at.fbp, at.fbc, at.landing_url, at.referrer, at.user_agent, lead.created_at),
      );
      for (const o of bundle.outbox) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO outbox (id, lead_id, destination, event_type, event_id, dedupe_key, status, attempts, max_attempts,
                 next_attempt_at, created_at, updated_at) VALUES (?,?,?,?,?,?, 'pending', 0, ?,?,?,?)`,
            )
            .bind(o.id, lead.id, o.destination, o.event_type, o.event_id, o.dedupe_key, o.max_attempts, o.next_attempt_at,
              lead.created_at, lead.created_at),
        );
      }

      try {
        // db.batch is one implicit transaction: any failing statement rolls everything back.
        await db.batch(stmts);
        return { kind: 'inserted', leadId: lead.id };
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const byKey = await db
          .prepare('SELECT id, request_hash FROM leads WHERE idempotency_key = ?')
          .bind(lead.idempotency_key)
          .first<{ id: string; request_hash: string }>();
        if (byKey) return { kind: 'idempotency_hit', leadId: byKey.id, requestHash: byKey.request_hash };
        const dup = await db
          .prepare(
            `UPDATE leads SET duplicate_count = duplicate_count + 1, last_duplicate_at = ?, updated_at = ?
             WHERE funnel_id = ? AND dedupe_key = ? RETURNING id`,
          )
          .bind(lead.created_at, lead.created_at, lead.funnel_id, lead.dedupe_key)
          .first<{ id: string }>();
        if (dup) return { kind: 'duplicate_contact', leadId: dup.id };
        // A unique violation that is neither of the two lead keys is a storage-level problem.
        throw err;
      }
    },

    async countLeadsByIpHashSince(ipHash: string, sinceMs: number): Promise<number> {
      const row = await db
        .prepare('SELECT COUNT(*) AS n FROM leads WHERE ip_hash = ? AND created_at >= ?')
        .bind(ipHash, sinceMs)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },
  };
}

export function createLeadReadRepository(db: D1Database): LeadReadRepository {
  return {
    async getMetaView(leadId, opts): Promise<MetaLeadView | null> {
      // The IP column is only selected when the caller asks for it (privacy by construction).
      const ipExpr = opts.includeIp
        ? '(SELECT c.ip_address FROM consents c WHERE c.lead_id = l.id AND c.granted = 1 ORDER BY c.granted_at, c.id LIMIT 1)'
        : 'NULL';
      const row = await db
        .prepare(
          `SELECT l.id AS lead_id, l.created_at AS created_at, a.user_agent AS user_agent, a.fbp AS fbp, a.fbc AS fbc,
                  ${ipExpr} AS ip_address
           FROM leads l LEFT JOIN attribution a ON a.lead_id = l.id WHERE l.id = ?`,
        )
        .bind(leadId)
        .first<MetaLeadView>();
      return row ?? null;
    },

    async getAirtableViews(leadIds): Promise<AirtableLeadView[]> {
      // Deliberately never touches lead_answers.
      const out: AirtableLeadView[] = [];
      for (const ids of chunk(leadIds, MAX_IN_PARAMS)) {
        const res = await db
          .prepare(
            `SELECT l.id AS lead_id, l.created_at AS created_at, l.first_name AS first_name, l.last_name AS last_name,
                    l.email AS email, l.phone_e164 AS phone_e164, l.attorney_represented AS attorney_represented,
                    l.variant AS variant, a.utm_source AS utm_source, a.utm_medium AS utm_medium,
                    a.utm_campaign AS utm_campaign, a.utm_content AS utm_content, a.utm_term AS utm_term,
                    (SELECT c.text_version FROM consents c WHERE c.lead_id = l.id AND c.granted = 1 ORDER BY c.granted_at, c.id LIMIT 1) AS consent_version,
                    (SELECT c.granted_at FROM consents c WHERE c.lead_id = l.id AND c.granted = 1 ORDER BY c.granted_at, c.id LIMIT 1) AS consent_at
             FROM leads l LEFT JOIN attribution a ON a.lead_id = l.id
             WHERE l.id IN (${placeholders(ids.length)})`,
          )
          .bind(...ids)
          .all<AirtableLeadView>();
        out.push(...res.results);
      }
      return out;
    },

    async getLeadDetail(leadId): Promise<LeadDetail | null> {
      const [lead, answers, consents, attribution, outbox] = await db.batch([
        db.prepare('SELECT * FROM leads WHERE id = ?').bind(leadId),
        db.prepare('SELECT * FROM lead_answers WHERE lead_id = ? ORDER BY step_index').bind(leadId),
        db.prepare('SELECT * FROM consents WHERE lead_id = ? ORDER BY granted_at, id').bind(leadId),
        db.prepare('SELECT * FROM attribution WHERE lead_id = ?').bind(leadId),
        db.prepare('SELECT * FROM outbox WHERE lead_id = ? ORDER BY created_at, id').bind(leadId),
      ]);
      const leadRow = (lead as D1Result<LeadRow>).results[0];
      if (!leadRow) return null;
      return {
        lead: leadRow,
        answers: (answers as D1Result<LeadAnswerRow>).results,
        consents: (consents as D1Result<ConsentRow>).results,
        attribution: (attribution as D1Result<AttributionRow>).results[0] ?? null,
        outbox: (outbox as D1Result<OutboxRow>).results,
      };
    },

    async listLeads(filter: LeadListFilter): Promise<Page<LeadRow>> {
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter.from !== undefined) { where.push('created_at >= ?'); params.push(filter.from); }
      if (filter.to !== undefined) { where.push('created_at <= ?'); params.push(filter.to); }
      if (filter.funnel_id !== undefined) { where.push('funnel_id = ?'); params.push(filter.funnel_id); }
      if (filter.variant !== undefined) { where.push('variant = ?'); params.push(filter.variant); }
      if (filter.attorney_represented !== undefined) {
        where.push('attorney_represented = ?');
        params.push(filter.attorney_represented);
      }
      const cur = decodeCursor(filter.cursor);
      if (cur) {
        where.push('(created_at < ? OR (created_at = ? AND id < ?))');
        params.push(cur.createdAt, cur.createdAt, cur.id);
      }
      const limit = clampLimit(filter.limit);
      const res = await db
        .prepare(
          `SELECT * FROM leads ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
           ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .bind(...params, limit + 1)
        .all<LeadRow>();
      const items = res.results.slice(0, limit);
      const last = items[items.length - 1];
      const more = res.results.length > limit && last !== undefined;
      return { items, next_cursor: more ? encodeCursor(last.created_at, last.id) : null };
    },

    async deleteLead(leadId): Promise<boolean> {
      // Children are deleted explicitly as well as by ON DELETE CASCADE, so erasure does not depend on the
      // foreign-key pragma. execution_logs has no FK: remove rows that carry the lead id.
      const results = await db.batch([
        db.prepare('DELETE FROM lead_answers WHERE lead_id = ?').bind(leadId),
        db.prepare('DELETE FROM consents WHERE lead_id = ?').bind(leadId),
        db.prepare('DELETE FROM attribution WHERE lead_id = ?').bind(leadId),
        db.prepare('DELETE FROM outbox WHERE lead_id = ?').bind(leadId),
        db.prepare('DELETE FROM execution_logs WHERE lead_id = ?').bind(leadId),
        db.prepare('DELETE FROM leads WHERE id = ?').bind(leadId),
      ]);
      const last = results[results.length - 1];
      return (last?.meta.changes ?? 0) > 0;
    },

    async purgeExpired({ now, dryRun, limit, leadIds }): Promise<{ leads: number }> {
      let ids: string[];
      if (leadIds === undefined) {
        const res = await db
          .prepare('SELECT id FROM leads WHERE purge_after <= ? AND anonymized_at IS NULL ORDER BY purge_after, id LIMIT ?')
          .bind(now, clampLimit(limit, 1000))
          .all<{ id: string }>();
        ids = res.results.map((r) => r.id);
      } else {
        ids = [];
        for (const part of chunk([...new Set(leadIds)].slice(0, clampLimit(limit, 1000)), MAX_IN_PARAMS - 1)) {
          const res = await db
            .prepare(`SELECT id FROM leads WHERE purge_after <= ? AND anonymized_at IS NULL AND id IN (${placeholders(part.length)})`)
            .bind(now, ...part)
            .all<{ id: string }>();
          ids.push(...res.results.map((r) => r.id));
        }
      }
      if (dryRun || ids.length === 0) return { leads: ids.length };
      for (const part of chunk(ids, 30)) {
        const ph = placeholders(part.length);
        await db.batch([
          db.prepare(`DELETE FROM lead_answers WHERE lead_id IN (${ph})`).bind(...part),
          db.prepare(`DELETE FROM consents WHERE lead_id IN (${ph})`).bind(...part),
          db.prepare(`DELETE FROM attribution WHERE lead_id IN (${ph})`).bind(...part),
          ...(leadIds === undefined
            ? []
            : [db.prepare(`DELETE FROM outbox WHERE destination = 'airtable_sync' AND lead_id IN (${ph})`).bind(...part)]),
          db
            .prepare(
              `UPDATE leads SET first_name = NULL, last_name = NULL, email = NULL, phone_e164 = NULL,
                 dedupe_key = 'purged:' || id, ip_hash = NULL, anonymized_at = ?, updated_at = ?
               WHERE id IN (${ph})`,
            )
            .bind(now, now, ...part),
        ]);
      }
      return { leads: ids.length };
    },

    async listExpired({ now, limit, after }): Promise<ExpiredLead[]> {
      const res = after
        ? await db
            .prepare(
              `SELECT id, purge_after FROM leads WHERE purge_after <= ? AND anonymized_at IS NULL
                 AND (purge_after > ? OR (purge_after = ? AND id > ?))
               ORDER BY purge_after, id LIMIT ?`,
            )
            .bind(now, after.purge_after, after.purge_after, after.id, clampLimit(limit, 1000))
            .all<{ id: string; purge_after: number }>()
        : await db
            .prepare('SELECT id, purge_after FROM leads WHERE purge_after <= ? AND anonymized_at IS NULL ORDER BY purge_after, id LIMIT ?')
            .bind(now, clampLimit(limit, 1000))
            .all<{ id: string; purge_after: number }>();
      const out: ExpiredLead[] = res.results.map((r) => ({ id: r.id, purge_after: r.purge_after, airtable: [] }));
      const byId = new Map(out.map((l) => [l.id, l]));
      for (const part of chunk(out.map((l) => l.id), MAX_IN_PARAMS)) {
        const rows = await db
          .prepare(
            `SELECT id, lead_id, status, external_ref FROM outbox
             WHERE destination = 'airtable_sync' AND lead_id IN (${placeholders(part.length)}) ORDER BY created_at, id`,
          )
          .bind(...part)
          .all<{ id: string; lead_id: string; status: OutboxRow['status']; external_ref: string | null }>();
        for (const r of rows.results) byId.get(r.lead_id)?.airtable.push({ id: r.id, status: r.status, external_ref: r.external_ref });
      }
      return out;
    },

    async pruneLogsAndEvents({ olderThan, dryRun }): Promise<{ logs: number; events: number; outbox?: number }> {
      // airtable_sync rows are never pruned here: they carry the Airtable record id (external_ref) that erasure
      // needs for as long as the lead exists. They are removed with the lead by deleteLead.
      const prunableOutbox = `status = 'delivered' AND destination <> 'airtable_sync' AND COALESCE(delivered_at, updated_at) < ?`;
      if (dryRun) {
        const [l, e, o] = await db.batch([
          db.prepare('SELECT COUNT(*) AS n FROM execution_logs WHERE created_at < ?').bind(olderThan),
          db.prepare('SELECT COUNT(*) AS n FROM funnel_events WHERE created_at < ?').bind(olderThan),
          db.prepare(`SELECT COUNT(*) AS n FROM outbox WHERE ${prunableOutbox}`).bind(olderThan),
        ]);
        return {
          logs: (l as D1Result<{ n: number }>).results[0]?.n ?? 0,
          events: (e as D1Result<{ n: number }>).results[0]?.n ?? 0,
          outbox: (o as D1Result<{ n: number }>).results[0]?.n ?? 0,
        };
      }
      const [l, e, o] = await db.batch([
        db.prepare('DELETE FROM execution_logs WHERE created_at < ?').bind(olderThan),
        db.prepare('DELETE FROM funnel_events WHERE created_at < ?').bind(olderThan),
        db.prepare(`DELETE FROM outbox WHERE ${prunableOutbox}`).bind(olderThan),
      ]);
      return { logs: l?.meta.changes ?? 0, events: e?.meta.changes ?? 0, outbox: o?.meta.changes ?? 0 };
    },
  };
}
