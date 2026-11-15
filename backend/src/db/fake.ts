/**
 * In-memory `Repositories` (owner: WP-B). Passes the same behavioral suite as the D1 implementation
 * (backend/test/db/repository.suite.ts). Intended for tests of the outbox, admin and route code.
 * Not used by the Worker at runtime.
 */
import type { FunnelEventName, OutboxDestination, OutboxStatus } from '@funnel/shared';
import type {
  AirtableLeadView,
  AttributionRow,
  ConsentRow,
  DestinationStateRow,
  LeadAnswerRow,
  LeadListFilter,
  LeadRow,
  MetaLeadView,
  NewExecutionLog,
  NewFunnelEvent,
  OutboxClaim,
  OutboxListFilter,
  OutboxRow,
  Page,
  Repositories,
} from './types';
import { decodeCursor, encodeCursor } from './d1/util';

const clamp = (n: number, max = 200): number => (Number.isFinite(n) ? Math.max(1, Math.min(max, Math.floor(n))) : 50);

function utcPeriod(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function pageOf<T extends { created_at: number; id: string }>(sorted: T[], limit: number, cursor: string | null | undefined): Page<T> {
  const cur = decodeCursor(cursor);
  const rest = cur ? sorted.filter((r) => r.created_at < cur.createdAt || (r.created_at === cur.createdAt && r.id < cur.id)) : sorted;
  const n = clamp(limit);
  const items = rest.slice(0, n);
  const last = items[items.length - 1];
  return { items, next_cursor: rest.length > n && last ? encodeCursor(last.created_at, last.id) : null };
}

const desc = <T extends { created_at: number; id: string }>(a: T, b: T): number =>
  b.created_at - a.created_at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

export interface FakeState {
  leads: Map<string, LeadRow>;
  answers: LeadAnswerRow[];
  consents: ConsentRow[];
  attribution: Map<string, AttributionRow>;
  outbox: Map<string, OutboxRow>;
  destinationState: Map<OutboxDestination, DestinationStateRow>;
  logs: Array<NewExecutionLog & { id: number }>;
  events: NewFunnelEvent[];
}

export interface FakeRepositories extends Repositories {
  state: FakeState;
  /** Failure injection: the next insertLeadBundle call throws (nothing is written). */
  failNextInsert: { value: boolean };
  /** Row counts per table, for atomicity assertions. */
  counts(): Record<'leads' | 'lead_answers' | 'consents' | 'attribution' | 'outbox' | 'execution_logs' | 'funnel_events', number>;
}

export function createFakeRepositories(): FakeRepositories {
  const state: FakeState = {
    leads: new Map(),
    answers: [],
    consents: [],
    attribution: new Map(),
    outbox: new Map(),
    destinationState: new Map(),
    logs: [],
    events: [],
  };
  const failNextInsert = { value: false };
  let logSeq = 0;

  const findByIdempotency = (key: string): LeadRow | undefined => [...state.leads.values()].find((l) => l.idempotency_key === key);
  const findByDedupe = (funnel: string, key: string): LeadRow | undefined =>
    [...state.leads.values()].find((l) => l.funnel_id === funnel && l.dedupe_key === key);

  /** Same claim fence as the D1 repository: still processing under the caller's attempts and lease. */
  function fenced(id: string, claim: OutboxClaim): OutboxRow | undefined {
    const row = state.outbox.get(id);
    if (!row || row.status !== 'processing' || row.attempts !== claim.attempts || row.locked_until !== claim.locked_until) return undefined;
    return row;
  }

  function ensureDest(destination: OutboxDestination, now: number): DestinationStateRow {
    const period = utcPeriod(now);
    let row = state.destinationState.get(destination);
    if (!row) {
      row = {
        destination, period, calls_used: 0, records_synced: 0, consecutive_429: 0,
        paused_until: null, pause_reason: null, last_call_at: null, updated_at: now,
      };
      state.destinationState.set(destination, row);
    } else if (row.period < period) {
      row.period = period;
      row.calls_used = 0;
      row.consecutive_429 = 0;
      if (row.pause_reason === 'monthly_quota') {
        row.paused_until = null;
        row.pause_reason = null;
      }
      row.updated_at = now;
    }
    if (row.paused_until !== null && row.paused_until <= now) {
      // A timed pause (rate_limit, or a manual pause with an end) that has elapsed is over.
      row.paused_until = null;
      row.pause_reason = null;
      row.updated_at = now;
    }
    return row;
  }

  function outboxFilter(filter: Omit<OutboxListFilter, 'limit' | 'cursor'>): OutboxRow[] {
    return [...state.outbox.values()].filter(
      (r) =>
        (filter.status === undefined || r.status === filter.status) &&
        (filter.destination === undefined || r.destination === filter.destination) &&
        (filter.lead_id === undefined || r.lead_id === filter.lead_id) &&
        (filter.from === undefined || r.created_at >= filter.from) &&
        (filter.to === undefined || r.created_at <= filter.to),
    );
  }

  const repos: FakeRepositories = {
    state,
    failNextInsert,
    counts: () => ({
      leads: state.leads.size,
      lead_answers: state.answers.length,
      consents: state.consents.length,
      attribution: state.attribution.size,
      outbox: state.outbox.size,
      execution_logs: state.logs.length,
      funnel_events: state.events.length,
    }),

    leads: {
      async insertLeadBundle(bundle) {
        if (failNextInsert.value) {
          failNextInsert.value = false;
          throw new Error('injected storage failure');
        }
        const { lead } = bundle;
        const byKey = findByIdempotency(lead.idempotency_key);
        if (byKey) return { kind: 'idempotency_hit', leadId: byKey.id, requestHash: byKey.request_hash };
        const byDedupe = findByDedupe(lead.funnel_id, lead.dedupe_key);
        if (byDedupe) {
          byDedupe.duplicate_count += 1;
          byDedupe.last_duplicate_at = lead.created_at;
          byDedupe.updated_at = lead.created_at;
          return { kind: 'duplicate_contact', leadId: byDedupe.id };
        }
        // Validate everything first so the insert is all-or-nothing like a D1 batch.
        const outboxKeys = new Set([...state.outbox.values()].map((o) => o.dedupe_key));
        const seen = new Set<string>();
        for (const o of bundle.outbox) {
          if (outboxKeys.has(o.dedupe_key) || seen.has(o.dedupe_key)) throw new Error('UNIQUE constraint failed: outbox.dedupe_key');
          seen.add(o.dedupe_key);
        }
        const answerKeys = new Set(bundle.answers.map((a) => a.question_key));
        if (answerKeys.size !== bundle.answers.length) throw new Error('UNIQUE constraint failed: lead_answers');
        const consentKeys = new Set(bundle.consents.map((c) => c.consent_type));
        if (consentKeys.size !== bundle.consents.length) throw new Error('UNIQUE constraint failed: consents');

        state.leads.set(lead.id, {
          ...lead,
          duplicate_count: 0,
          last_duplicate_at: null,
          updated_at: lead.created_at,
          anonymized_at: null,
        });
        for (const a of bundle.answers) state.answers.push({ ...a, lead_id: lead.id, created_at: lead.created_at });
        for (const c of bundle.consents) state.consents.push({ ...c, lead_id: lead.id });
        state.attribution.set(lead.id, { ...bundle.attribution, lead_id: lead.id, created_at: lead.created_at });
        for (const o of bundle.outbox) {
          state.outbox.set(o.id, {
            ...o,
            lead_id: lead.id,
            status: 'pending',
            attempts: 0,
            locked_until: null,
            last_status_code: null,
            last_error: null,
            external_ref: null,
            replay_count: 0,
            created_at: lead.created_at,
            updated_at: lead.created_at,
            delivered_at: null,
          });
        }
        return { kind: 'inserted', leadId: lead.id };
      },

      async countLeadsByIpHashSince(ipHash, sinceMs) {
        return [...state.leads.values()].filter((l) => l.ip_hash === ipHash && l.created_at >= sinceMs).length;
      },
    },

    leadReads: {
      async getMetaView(leadId, opts): Promise<MetaLeadView | null> {
        const lead = state.leads.get(leadId);
        if (!lead) return null;
        const a = state.attribution.get(leadId);
        const consent = state.consents.filter((c) => c.lead_id === leadId && c.granted === 1).sort((x, y) => x.granted_at - y.granted_at)[0];
        return {
          lead_id: leadId,
          created_at: lead.created_at,
          user_agent: a?.user_agent ?? null,
          fbp: a?.fbp ?? null,
          fbc: a?.fbc ?? null,
          ip_address: opts.includeIp ? (consent?.ip_address ?? null) : null,
        };
      },

      async getAirtableViews(leadIds): Promise<AirtableLeadView[]> {
        const out: AirtableLeadView[] = [];
        for (const id of leadIds) {
          const l = state.leads.get(id);
          if (!l) continue;
          const a = state.attribution.get(id);
          const c = state.consents.filter((x) => x.lead_id === id && x.granted === 1).sort((x, y) => x.granted_at - y.granted_at)[0];
          out.push({
            lead_id: id,
            created_at: l.created_at,
            first_name: l.first_name,
            last_name: l.last_name,
            email: l.email,
            phone_e164: l.phone_e164,
            attorney_represented: l.attorney_represented,
            variant: l.variant,
            utm_source: a?.utm_source ?? null,
            utm_medium: a?.utm_medium ?? null,
            utm_campaign: a?.utm_campaign ?? null,
            utm_content: a?.utm_content ?? null,
            utm_term: a?.utm_term ?? null,
            consent_version: c?.text_version ?? null,
            consent_at: c?.granted_at ?? null,
          });
        }
        return out;
      },

      async getLeadDetail(leadId) {
        const lead = state.leads.get(leadId);
        if (!lead) return null;
        return {
          lead: { ...lead },
          answers: state.answers.filter((a) => a.lead_id === leadId).sort((a, b) => a.step_index - b.step_index),
          consents: state.consents.filter((c) => c.lead_id === leadId),
          attribution: state.attribution.get(leadId) ?? null,
          outbox: [...state.outbox.values()].filter((o) => o.lead_id === leadId).sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1)),
        };
      },

      async listLeads(filter: LeadListFilter) {
        const rows = [...state.leads.values()]
          .filter(
            (l) =>
              (filter.from === undefined || l.created_at >= filter.from) &&
              (filter.to === undefined || l.created_at <= filter.to) &&
              (filter.funnel_id === undefined || l.funnel_id === filter.funnel_id) &&
              (filter.variant === undefined || l.variant === filter.variant) &&
              (filter.attorney_represented === undefined || l.attorney_represented === filter.attorney_represented),
          )
          .sort(desc);
        return pageOf(rows, filter.limit, filter.cursor);
      },

      async deleteLead(leadId) {
        if (!state.leads.delete(leadId)) return false;
        state.answers = state.answers.filter((a) => a.lead_id !== leadId);
        state.consents = state.consents.filter((c) => c.lead_id !== leadId);
        state.attribution.delete(leadId);
        for (const [id, o] of state.outbox) if (o.lead_id === leadId) state.outbox.delete(id);
        state.logs = state.logs.filter((l) => l.lead_id !== leadId);
        return true;
      },

      async purgeExpired({ now, dryRun, limit, leadIds }) {
        const only = leadIds === undefined ? null : new Set(leadIds);
        const due = [...state.leads.values()]
          .filter((l) => l.purge_after <= now && l.anonymized_at === null && (only === null || only.has(l.id)))
          .sort((a, b) => a.purge_after - b.purge_after || (a.id < b.id ? -1 : 1))
          .slice(0, clamp(limit, 1000));
        if (dryRun) return { leads: due.length };
        const ids = new Set(due.map((l) => l.id));
        state.answers = state.answers.filter((a) => !ids.has(a.lead_id));
        state.consents = state.consents.filter((c) => !ids.has(c.lead_id));
        for (const id of ids) state.attribution.delete(id);
        if (only !== null) {
          for (const [id, o] of state.outbox) if (o.destination === 'airtable_sync' && ids.has(o.lead_id)) state.outbox.delete(id);
        }
        for (const l of due) {
          l.first_name = null;
          l.last_name = null;
          l.email = null;
          l.phone_e164 = null;
          l.dedupe_key = `purged:${l.id}`;
          l.ip_hash = null;
          l.anonymized_at = now;
          l.updated_at = now;
        }
        return { leads: due.length };
      },

      async listExpired({ now, limit, after }) {
        const outbox = [...state.outbox.values()].sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
        return [...state.leads.values()]
          .filter((l) => l.purge_after <= now && l.anonymized_at === null)
          .filter((l) => !after || l.purge_after > after.purge_after || (l.purge_after === after.purge_after && l.id > after.id))
          .sort((a, b) => a.purge_after - b.purge_after || (a.id < b.id ? -1 : 1))
          .slice(0, clamp(limit, 1000))
          .map((l) => ({
            id: l.id,
            purge_after: l.purge_after,
            airtable: outbox
              .filter((o) => o.lead_id === l.id && o.destination === 'airtable_sync')
              .map((o) => ({ id: o.id, status: o.status, external_ref: o.external_ref })),
          }));
      },

      async pruneLogsAndEvents({ olderThan, dryRun }) {
        const logs = state.logs.filter((l) => l.created_at < olderThan);
        const events = state.events.filter((e) => e.created_at < olderThan);
        // airtable_sync rows are kept while the lead exists: erasure needs their external_ref.
        const old = [...state.outbox.values()].filter(
          (o) => o.status === 'delivered' && o.destination !== 'airtable_sync' && (o.delivered_at ?? o.updated_at) < olderThan,
        );
        if (!dryRun) {
          state.logs = state.logs.filter((l) => l.created_at >= olderThan);
          state.events = state.events.filter((e) => e.created_at >= olderThan);
          for (const o of old) state.outbox.delete(o.id);
        }
        return { logs: logs.length, events: events.length, outbox: old.length };
      },
    },

    outbox: {
      async claimDue(opts) {
        if (opts.destinations.length === 0 || opts.limit <= 0) return [];
        const due = [...state.outbox.values()]
          .filter(
            (r) =>
              opts.destinations.includes(r.destination) &&
              (opts.leadId === undefined || r.lead_id === opts.leadId) &&
              ((r.status === 'pending' && r.next_attempt_at <= opts.now) ||
                (r.status === 'processing' && (r.locked_until === null || r.locked_until <= opts.now))),
          )
          .sort((a, b) => a.next_attempt_at - b.next_attempt_at || a.created_at - b.created_at || (a.id < b.id ? -1 : 1))
          .slice(0, Math.floor(opts.limit));
        for (const r of due) {
          r.status = 'processing';
          r.attempts += 1;
          r.locked_until = opts.now + opts.leaseMs;
          r.updated_at = opts.now;
        }
        return due.map((r) => ({ ...r }));
      },

      async markDelivered(id, r) {
        const row = fenced(id, r.claim);
        if (!row) return false;
        row.status = 'delivered';
        row.delivered_at = r.now;
        row.locked_until = null;
        row.last_status_code = r.statusCode;
        row.last_error = null;
        row.external_ref = r.externalRef ?? row.external_ref;
        row.updated_at = r.now;
        return true;
      },

      async markRetry(id, r) {
        const row = fenced(id, r.claim);
        if (!row) return false;
        row.status = 'pending';
        row.next_attempt_at = r.nextAttemptAt;
        row.locked_until = null;
        row.last_status_code = r.statusCode;
        row.last_error = r.error === null ? null : r.error.slice(0, 500);
        row.updated_at = r.now;
        return true;
      },

      async markDead(id, r) {
        const row = fenced(id, r.claim);
        if (!row) return false;
        row.status = 'dead';
        row.locked_until = null;
        row.last_status_code = r.statusCode;
        row.last_error = r.error === null ? null : r.error.slice(0, 500);
        row.updated_at = r.now;
        return true;
      },

      async markCancelled(id, r) {
        const row = fenced(id, r.claim);
        if (!row) return false;
        row.status = 'cancelled';
        row.locked_until = null;
        row.last_error = r.reason.slice(0, 500);
        row.updated_at = r.now;
        return true;
      },

      async defer(rows, r) {
        let applied = 0;
        for (const claim of rows) {
          const row = fenced(claim.id, claim);
          if (!row) continue;
          row.status = 'pending';
          row.next_attempt_at = r.nextAttemptAt;
          row.locked_until = null;
          row.attempts = Math.max(row.attempts - 1, 0);
          row.updated_at = r.now;
          applied++;
        }
        return applied;
      },

      async replay(id, opts) {
        const row = state.outbox.get(id);
        if (!row) return 'not_found';
        const ok = row.status === 'dead' || row.status === 'cancelled' || row.status === 'pending' || (opts.force && row.status === 'delivered');
        if (!ok) return 'invalid_state';
        row.status = 'pending';
        row.attempts = 0;
        row.next_attempt_at = opts.now;
        row.locked_until = null;
        row.delivered_at = null;
        row.replay_count += 1;
        row.updated_at = opts.now;
        return 'replayed';
      },

      async replayMany(filter, now) {
        const statuses: OutboxStatus[] =
          filter.status === undefined ? ['dead', 'cancelled'] : ['dead', 'cancelled', 'pending'].includes(filter.status) ? [filter.status] : [];
        if (statuses.length === 0) return 0;
        const rows = outboxFilter({ ...filter, status: undefined })
          .filter((r) => statuses.includes(r.status))
          .sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1))
          .slice(0, clamp(filter.limit, 1000));
        for (const row of rows) {
          row.status = 'pending';
          row.attempts = 0;
          row.next_attempt_at = now;
          row.locked_until = null;
          row.delivered_at = null;
          row.replay_count += 1;
          row.updated_at = now;
        }
        return rows.length;
      },

      async list(filter) {
        const rows = outboxFilter(filter).sort(desc);
        const page = pageOf(rows, filter.limit, filter.cursor);
        return { items: page.items.map((r) => ({ ...r })), next_cursor: page.next_cursor };
      },

      async countByStatus() {
        const m = new Map<string, { destination: OutboxDestination; status: OutboxStatus; n: number }>();
        for (const r of state.outbox.values()) {
          const k = `${r.destination}|${r.status}`;
          const cur = m.get(k) ?? { destination: r.destination, status: r.status, n: 0 };
          cur.n += 1;
          m.set(k, cur);
        }
        return [...m.values()].sort((a, b) => (a.destination + a.status < b.destination + b.status ? -1 : 1));
      },

      async oldestPendingAt() {
        const times = [...state.outbox.values()].filter((r) => r.status === 'pending').map((r) => r.created_at);
        return times.length ? Math.min(...times) : null;
      },
    },

    destinationState: {
      async get(destination, now) {
        return { ...ensureDest(destination, now) };
      },
      async recordCallStarted(destination, now) {
        const row = ensureDest(destination, now);
        row.calls_used += 1;
        row.last_call_at = now;
        row.updated_at = now;
        return { ...row };
      },
      async recordCallResult(destination, r) {
        const row = ensureDest(destination, r.now);
        row.consecutive_429 = r.got429 ? row.consecutive_429 + 1 : 0;
        row.records_synced = Math.max(
          0,
          row.records_synced + Math.max(0, Math.floor(r.recordsCreated)) - Math.max(0, Math.floor(r.recordsDeleted ?? 0)),
        );
        row.updated_at = r.now;
        return { ...row };
      },
      async pause(destination, p) {
        const row = ensureDest(destination, p.now);
        row.paused_until = p.until;
        row.pause_reason = p.reason;
        row.updated_at = p.now;
      },
      async resume(destination, now, opts) {
        const row = ensureDest(destination, now);
        if (opts?.recordsSynced !== undefined) row.records_synced = Math.max(0, Math.floor(opts.recordsSynced));
        row.paused_until = null;
        row.pause_reason = null;
        row.consecutive_429 = 0;
        row.updated_at = now;
        for (const o of state.outbox.values()) {
          if (o.destination === destination && o.status === 'pending' && o.next_attempt_at > now) {
            o.next_attempt_at = now;
            o.updated_at = now;
          }
        }
      },
    },

    logs: {
      async append(entry) {
        logSeq += 1;
        state.logs.push({
          ...entry,
          run_id: entry.run_id ?? null,
          trigger_source: entry.trigger_source ?? null,
          outbox_id: entry.outbox_id ?? null,
          lead_id: entry.lead_id ?? null,
          destination: entry.destination ?? null,
          action: entry.action ?? null,
          attempt: entry.attempt ?? null,
          http_status: entry.http_status ?? null,
          duration_ms: entry.duration_ms ?? null,
          error_code: entry.error_code ?? null,
          message: entry.message === undefined || entry.message === null ? null : entry.message.slice(0, 500),
          meta: entry.meta ?? null,
          id: logSeq,
        });
      },
      async listRecent(filter) {
        return state.logs
          .filter((l) => (filter.kind === undefined || l.kind === filter.kind) && (filter.outbox_id === undefined || l.outbox_id === filter.outbox_id) && (filter.trigger_source === undefined || l.trigger_source === filter.trigger_source))
          .sort((a, b) => b.id - a.id)
          .slice(0, clamp(filter.limit));
      },
    },

    funnelEvents: {
      async insertMany(events) {
        state.events.push(...events.map((e) => ({ ...e })));
      },
      async countsByStep(filter) {
        const m = new Map<string, { variant: string | null; name: FunnelEventName; step_key: string | null; n: number }>();
        for (const e of state.events) {
          if ((filter.from !== undefined && e.created_at < filter.from) || (filter.to !== undefined && e.created_at > filter.to)) continue;
          const k = `${e.variant}|${e.name}|${e.step_key}`;
          const cur = m.get(k) ?? { variant: e.variant, name: e.name, step_key: e.step_key, n: 0 };
          cur.n += 1;
          m.set(k, cur);
        }
        return [...m.values()];
      },
    },
  };
  return repos;
}
