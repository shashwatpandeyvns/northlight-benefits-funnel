import type { DestinationPauseReason, OutboxDestination, OutboxStatus } from '@funnel/shared';
import type {
  AttributionRow,
  ConsentRow,
  DestinationStateRow,
  LeadAnswerRow,
  LeadRow,
  NewExecutionLog,
  NewFunnelEvent,
  OutboxRow,
  Page,
  Repositories,
} from '../../src/db/types';

/** WP-E's own in-memory Repositories for admin tests (does not import WP-B's fake). */
export interface Store {
  leads: LeadRow[];
  answers: LeadAnswerRow[];
  consents: ConsentRow[];
  attribution: AttributionRow[];
  outbox: OutboxRow[];
  state: Map<string, DestinationStateRow>;
  logs: Array<NewExecutionLog & { id: number }>;
  events: NewFunnelEvent[];
  purgeable: number;
  prunable: { logs: number; events: number };
  calls: string[];
}

export function emptyStore(): Store {
  return {
    leads: [],
    answers: [],
    consents: [],
    attribution: [],
    outbox: [],
    state: new Map(),
    logs: [],
    events: [],
    purgeable: 0,
    prunable: { logs: 0, events: 0 },
    calls: [],
  };
}

function period(now: number): string {
  return new Date(now).toISOString().slice(0, 7);
}

function page<T extends { created_at: number }>(rows: T[], limit: number, cursor: string | null | undefined): Page<T> {
  const sorted = [...rows].sort((a, b) => a.created_at - b.created_at);
  const start = cursor ? Number(cursor) : 0;
  const items = sorted.slice(start, start + limit);
  const next = start + limit < sorted.length ? String(start + limit) : null;
  return { items, next_cursor: next };
}

export function createFakeRepos(s: Store): Repositories {
  const getState = (d: OutboxDestination, now: number): DestinationStateRow => {
    let row = s.state.get(d);
    if (!row) {
      row = { destination: d, period: period(now), calls_used: 0, records_synced: 0, consecutive_429: 0, paused_until: null, pause_reason: null, last_call_at: null, updated_at: now };
      s.state.set(d, row);
    }
    return row;
  };
  return {
    leads: {
      insertLeadBundle: async () => {
        throw new Error('not used by admin tests');
      },
      countLeadsByIpHashSince: async () => 0,
    },
    leadReads: {
      getMetaView: async () => null,
      getAirtableViews: async () => [],
      getLeadDetail: async (id) => {
        const lead = s.leads.find((l) => l.id === id);
        if (!lead) return null;
        return {
          lead,
          answers: s.answers.filter((a) => a.lead_id === id),
          consents: s.consents.filter((c) => c.lead_id === id),
          attribution: s.attribution.find((a) => a.lead_id === id) ?? null,
          outbox: s.outbox.filter((o) => o.lead_id === id),
        };
      },
      listLeads: async (f) => {
        const rows = s.leads.filter(
          (l) =>
            (f.from === undefined || l.created_at >= f.from) &&
            (f.to === undefined || l.created_at <= f.to) &&
            (f.funnel_id === undefined || l.funnel_id === f.funnel_id) &&
            (f.variant === undefined || l.variant === f.variant) &&
            (f.attorney_represented === undefined || l.attorney_represented === f.attorney_represented),
        );
        return page(rows, f.limit, f.cursor);
      },
      deleteLead: async (id) => {
        const had = s.leads.some((l) => l.id === id);
        s.leads = s.leads.filter((l) => l.id !== id);
        s.answers = s.answers.filter((a) => a.lead_id !== id);
        s.consents = s.consents.filter((c) => c.lead_id !== id);
        s.attribution = s.attribution.filter((a) => a.lead_id !== id);
        s.outbox = s.outbox.filter((o) => o.lead_id !== id);
        return had;
      },
      purgeExpired: async ({ now, dryRun, limit, leadIds }) => {
        s.calls.push(`purgeExpired:${dryRun}`);
        if (leadIds === undefined) {
          const n = Math.min(s.purgeable, limit);
          if (!dryRun) s.purgeable -= n;
          return { leads: n };
        }
        // Seeded-lead mode (used by the Airtable-aware retention tests).
        const ids = new Set(leadIds);
        const due = s.leads.filter((l) => ids.has(l.id) && l.purge_after <= now && l.anonymized_at === null).slice(0, limit);
        if (dryRun) return { leads: due.length };
        const purged = new Set(due.map((l) => l.id));
        s.answers = s.answers.filter((a) => !purged.has(a.lead_id));
        s.consents = s.consents.filter((c) => !purged.has(c.lead_id));
        s.attribution = s.attribution.filter((a) => !purged.has(a.lead_id));
        s.outbox = s.outbox.filter((o) => !(o.destination === 'airtable_sync' && purged.has(o.lead_id)));
        for (const l of due) Object.assign(l, { first_name: null, last_name: null, email: null, phone_e164: null, ip_hash: null, dedupe_key: `purged:${l.id}`, anonymized_at: now, updated_at: now });
        return { leads: due.length };
      },
      listExpired: async ({ now, limit, after }) =>
        s.leads
          .filter((l) => l.purge_after <= now && l.anonymized_at === null)
          .filter((l) => !after || l.purge_after > after.purge_after || (l.purge_after === after.purge_after && l.id > after.id))
          .sort((a, b) => a.purge_after - b.purge_after || (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map((l) => ({
            id: l.id,
            purge_after: l.purge_after,
            airtable: s.outbox
              .filter((o) => o.lead_id === l.id && o.destination === 'airtable_sync')
              .map((o) => ({ id: o.id, status: o.status, external_ref: o.external_ref })),
          })),
      pruneLogsAndEvents: async ({ dryRun }) => {
        s.calls.push(`prune:${dryRun}`);
        const r = { ...s.prunable };
        if (!dryRun) s.prunable = { logs: 0, events: 0 };
        return r;
      },
    },
    outbox: {
      claimDue: async () => [],
      markDelivered: async () => true,
      markRetry: async () => true,
      markDead: async () => true,
      markCancelled: async () => true,
      defer: async () => 0,
      replay: async (id, { now, force }) => {
        const row = s.outbox.find((o) => o.id === id);
        if (!row) return 'not_found';
        const allowed: OutboxStatus[] = force ? ['dead', 'cancelled', 'pending', 'delivered'] : ['dead', 'cancelled', 'pending'];
        if (!allowed.includes(row.status)) return 'invalid_state';
        Object.assign(row, { status: 'pending', attempts: 0, next_attempt_at: now, replay_count: row.replay_count + 1, updated_at: now });
        return 'replayed';
      },
      replayMany: async (f, now) => {
        let n = 0;
        for (const row of s.outbox) {
          if (n >= f.limit) break;
          if (f.status && row.status !== f.status) continue;
          if (f.destination && row.destination !== f.destination) continue;
          Object.assign(row, { status: 'pending', attempts: 0, next_attempt_at: now, updated_at: now });
          n++;
        }
        return n;
      },
      list: async (f) => page(s.outbox.filter((o) => (!f.status || o.status === f.status) && (!f.destination || o.destination === f.destination) && (!f.lead_id || o.lead_id === f.lead_id)), f.limit, f.cursor),
      countByStatus: async () => {
        const m = new Map<string, { destination: OutboxDestination; status: OutboxStatus; n: number }>();
        for (const o of s.outbox) {
          const k = `${o.destination}:${o.status}`;
          const e = m.get(k) ?? { destination: o.destination, status: o.status, n: 0 };
          e.n++;
          m.set(k, e);
        }
        return [...m.values()];
      },
      oldestPendingAt: async () => {
        const t = s.outbox.filter((o) => o.status === 'pending').map((o) => o.created_at);
        return t.length ? Math.min(...t) : null;
      },
    },
    destinationState: {
      get: async (d, now) => getState(d, now),
      recordCallStarted: async (d, now) => {
        const r = getState(d, now);
        r.calls_used++;
        r.last_call_at = now;
        return r;
      },
      recordCallResult: async (d, { now, got429, recordsCreated, recordsDeleted }) => {
        const r = getState(d, now);
        r.records_synced = Math.max(0, r.records_synced + recordsCreated - (recordsDeleted ?? 0));
        r.consecutive_429 = got429 ? r.consecutive_429 + 1 : 0;
        return r;
      },
      pause: async (d, { now, until, reason }) => {
        const r = getState(d, now);
        r.paused_until = until;
        r.pause_reason = reason as DestinationPauseReason;
      },
      resume: async (d, now, opts) => {
        const r = getState(d, now);
        if (opts?.recordsSynced !== undefined) r.records_synced = opts.recordsSynced;
        r.paused_until = null;
        r.pause_reason = null;
      },
    },
    logs: {
      append: async (e) => {
        s.logs.push({ ...e, id: s.logs.length + 1 });
      },
      listRecent: async ({ kind, outbox_id, trigger_source, limit }) =>
        s.logs
          .filter((l) => (!kind || l.kind === kind) && (!outbox_id || l.outbox_id === outbox_id) && (!trigger_source || l.trigger_source === trigger_source))
          .slice(-limit)
          .reverse(),
    },
    funnelEvents: {
      insertMany: async (e) => {
        s.events.push(...e);
      },
      countsByStep: async () => {
        const m = new Map<string, { variant: string | null; name: NewFunnelEvent['name']; step_key: string | null; n: number }>();
        for (const e of s.events) {
          const k = `${e.variant}|${e.name}|${e.step_key}`;
          const r = m.get(k) ?? { variant: e.variant, name: e.name, step_key: e.step_key, n: 0 };
          r.n++;
          m.set(k, r);
        }
        return [...m.values()];
      },
    },
  };
}

// ---- synthetic seed data (example.com / 555-01xx only) ---------------------------------------

export const T0 = Date.UTC(2026, 10, 14, 12, 0, 0);

export function seedLead(s: Store, n: number, over: Partial<LeadRow> = {}): LeadRow {
  const id = `lead-${n}`;
  const lead: LeadRow = {
    id,
    idempotency_key: `key-${n}`,
    request_hash: 'hash',
    dedupe_key: `dedupe-${n}`,
    funnel_id: 'ssd-qualification',
    funnel_version: '1.0.0',
    variant: 'default',
    age_gate_threshold: 40,
    qualification_status: 'unknown',
    attorney_represented: 0,
    first_name: `Ada${n}`,
    last_name: 'Example',
    email: `ada${n}@example.com`,
    phone_e164: `+155501${String(n).padStart(2, '0')}00`,
    spam_check: 'passed',
    ip_hash: 'iphash',
    duplicate_count: 0,
    last_duplicate_at: null,
    created_at: T0 - n * 3_600_000,
    updated_at: T0,
    purge_after: T0 + 1e9,
    anonymized_at: null,
    ...over,
  };
  s.leads.push(lead);
  s.answers.push(
    { lead_id: id, question_key: 'start_age_gate', answer_value: 'yes', step_index: 0, created_at: lead.created_at },
    { lead_id: id, question_key: 'receiving_ben', answer_value: 'none', step_index: 1, created_at: lead.created_at },
  );
  s.consents.push({
    id: `consent-${n}`,
    lead_id: id,
    consent_type: 'contact_tcpa',
    granted: 1,
    text_version: '2026-11-14',
    consent_text: 'synthetic consent text',
    text_sha256: 'sha',
    page_url: null,
    ip_address: null,
    user_agent: null,
    granted_at: lead.created_at,
  });
  s.attribution.push({
    lead_id: id, utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'c1', utm_content: null, utm_term: null,
    fbclid: null, gclid: null, fbp: null, fbc: null, landing_url: null, referrer: null, user_agent: null, created_at: lead.created_at,
  });
  return lead;
}

export function seedOutbox(s: Store, leadId: string, destination: OutboxDestination, status: OutboxStatus, over: Partial<OutboxRow> = {}): OutboxRow {
  const row: OutboxRow = {
    id: `ob-${leadId}-${destination}`,
    lead_id: leadId,
    destination,
    event_type: 'lead.created',
    event_id: `lead-key-${leadId}`,
    dedupe_key: `${destination}:lead.created:${leadId}`,
    status,
    attempts: status === 'dead' ? 10 : 0,
    max_attempts: 10,
    next_attempt_at: T0,
    locked_until: null,
    last_status_code: null,
    last_error: null,
    external_ref: null,
    replay_count: 0,
    created_at: T0 - 1000,
    updated_at: T0,
    delivered_at: status === 'delivered' ? T0 : null,
    ...over,
  };
  s.outbox.push(row);
  return row;
}
