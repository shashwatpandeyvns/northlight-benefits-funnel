/** In-memory Repositories for WP-C tests (own copy; WP-B's db/fake.ts is not imported in wave 1). Synthetic data only. */
import type { DestinationPauseReason, OutboxDestination, OutboxStatus } from '@funnel/shared';
import type {
  AirtableLeadView,
  ConsentRow,
  DestinationStateRow,
  LeadRow,
  MetaLeadView,
  NewExecutionLog,
  OutboxClaim,
  OutboxRow,
  Repositories,
} from '../../src/db/types';
import type { Env } from '../../src/env';

export interface FakeWorld {
  repos: Repositories;
  outbox: Map<string, OutboxRow>;
  logs: Array<NewExecutionLog & { id: number }>;
  state: Map<OutboxDestination, DestinationStateRow>;
  leads: Map<string, LeadRow>;
  /** Names of lead_answers reads (must stay empty). */
  answerReads: string[];
  clock: { now: number };
  addLead(id: string, over?: Partial<LeadRow>): LeadRow;
  addOutbox(over: Partial<OutboxRow> & { id: string; lead_id: string; destination: OutboxDestination }): OutboxRow;
  eraseLead(id: string): void;
}

const period = (ms: number) => new Date(ms).toISOString().slice(0, 7);

export function createWorld(startMs = Date.UTC(2026, 10, 14, 10, 0, 0)): FakeWorld {
  const clock = { now: startMs };
  const outbox = new Map<string, OutboxRow>();
  const logs: Array<NewExecutionLog & { id: number }> = [];
  const state = new Map<OutboxDestination, DestinationStateRow>();
  const leads = new Map<string, LeadRow>();
  const answerReads: string[] = [];

  const row = (id: string): OutboxRow => {
    const r = outbox.get(id);
    if (!r) throw new Error(`no outbox row ${id}`);
    return r;
  };
  const touch = (r: OutboxRow, now: number) => {
    r.updated_at = now;
  };
  /** Claim fence, as in the real repositories. */
  const holds = (r: OutboxRow, claim: OutboxClaim) =>
    r.status === 'processing' && r.attempts === claim.attempts && r.locked_until === claim.locked_until;

  const repos: Repositories = {
    leads: {
      insertLeadBundle: async () => {
        throw new Error('not used');
      },
      countLeadsByIpHashSince: async () => 0,
    },
    leadReads: {
      getMetaView: async (leadId, opts): Promise<MetaLeadView | null> => {
        const l = leads.get(leadId);
        if (!l) return null;
        return {
          lead_id: leadId,
          created_at: l.created_at,
          user_agent: 'TestAgent/1.0',
          fbp: 'fb.1.1700000000000.1234567890',
          fbc: null,
          ip_address: opts.includeIp ? '203.0.113.5' : null,
        };
      },
      getAirtableViews: async (ids): Promise<AirtableLeadView[]> =>
        ids.flatMap((id) => {
          const l = leads.get(id);
          if (!l) return [];
          return [
            {
              lead_id: id,
              created_at: l.created_at,
              first_name: l.first_name,
              last_name: l.last_name,
              email: l.email,
              phone_e164: l.phone_e164,
              attorney_represented: l.attorney_represented,
              variant: l.variant,
              utm_source: 'test',
              utm_medium: null,
              utm_campaign: null,
              utm_content: null,
              utm_term: null,
              consent_version: '2026-11-14',
              consent_at: l.created_at,
            },
          ];
        }),
      getLeadDetail: async (leadId) => {
        const l = leads.get(leadId);
        if (!l) return null;
        const consent: ConsentRow = {
          id: `c-${leadId}`,
          lead_id: leadId,
          consent_type: 'contact_tcpa',
          granted: 1,
          text_version: '2026-11-14',
          consent_text: 'synthetic',
          text_sha256: 'x',
          page_url: null,
          ip_address: null,
          user_agent: null,
          granted_at: l.created_at,
        };
        // Answers deliberately populated so a test can prove they never leave.
        return {
          lead: l,
          answers: [{ lead_id: leadId, question_key: 'q', answer_value: 'SECRET-ANSWER', step_index: 1, created_at: l.created_at }],
          consents: [consent],
          attribution: null,
          outbox: [],
        };
      },
      listLeads: async () => ({ items: [], next_cursor: null }),
      deleteLead: async () => false,
      purgeExpired: async () => ({ leads: 0 }),
      listExpired: async () => [],
      pruneLogsAndEvents: async () => ({ logs: 0, events: 0 }),
    },
    outbox: {
      claimDue: async (o) => {
        const due = [...outbox.values()]
          .filter(
            (r) =>
              o.destinations.includes(r.destination) &&
              (o.leadId === undefined || r.lead_id === o.leadId) &&
              ((r.status === 'pending' && r.next_attempt_at <= o.now) ||
                (r.status === 'processing' && (r.locked_until ?? 0) <= o.now)),
          )
          .sort((a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id))
          .slice(0, o.limit);
        for (const r of due) {
          r.status = 'processing';
          r.locked_until = o.now + o.leaseMs;
          r.attempts += 1;
          touch(r, o.now);
        }
        return due.map((r) => ({ ...r }));
      },
      markDelivered: async (id, r) => {
        const x = row(id);
        if (!holds(x, r.claim)) return false;
        x.status = 'delivered';
        x.delivered_at = r.now;
        x.last_status_code = r.statusCode;
        x.external_ref = r.externalRef ?? null;
        x.locked_until = null;
        touch(x, r.now);
        return true;
      },
      markRetry: async (id, r) => {
        const x = row(id);
        if (!holds(x, r.claim)) return false;
        x.status = 'pending';
        x.next_attempt_at = r.nextAttemptAt;
        x.last_status_code = r.statusCode;
        x.last_error = r.error;
        x.locked_until = null;
        touch(x, r.now);
        return true;
      },
      markDead: async (id, r) => {
        const x = row(id);
        if (!holds(x, r.claim)) return false;
        x.status = 'dead';
        x.last_status_code = r.statusCode;
        x.last_error = r.error;
        x.locked_until = null;
        touch(x, r.now);
        return true;
      },
      markCancelled: async (id, r) => {
        const x = row(id);
        if (!holds(x, r.claim)) return false;
        x.status = 'cancelled';
        x.last_error = r.reason;
        x.locked_until = null;
        touch(x, r.now);
        return true;
      },
      defer: async (rows, r) => {
        let applied = 0;
        for (const claim of rows) {
          const x = row(claim.id);
          if (!holds(x, claim)) continue;
          applied++;
          x.status = 'pending';
          x.next_attempt_at = r.nextAttemptAt;
          x.attempts = Math.max(x.attempts - 1, 0);
          x.locked_until = null;
          touch(x, r.now);
        }
        return applied;
      },
      replay: async (id, o) => {
        const x = outbox.get(id);
        if (!x) return 'not_found';
        const ok = ['dead', 'cancelled', 'pending'].includes(x.status) || (o.force && x.status === 'delivered');
        if (!ok) return 'invalid_state';
        x.status = 'pending';
        x.attempts = 0;
        x.replay_count += 1;
        x.next_attempt_at = o.now;
        return 'replayed';
      },
      replayMany: async (f, now) => {
        let n = 0;
        for (const x of outbox.values()) {
          if (x.status === 'dead' && (!f.destination || f.destination === x.destination)) {
            x.status = 'pending';
            x.attempts = 0;
            x.replay_count += 1;
            x.next_attempt_at = now;
            n++;
          }
        }
        return n;
      },
      list: async () => ({ items: [...outbox.values()], next_cursor: null }),
      countByStatus: async () => {
        const m = new Map<string, { destination: OutboxDestination; status: OutboxStatus; n: number }>();
        for (const r of outbox.values()) {
          const k = `${r.destination}|${r.status}`;
          const e = m.get(k) ?? { destination: r.destination, status: r.status, n: 0 };
          e.n++;
          m.set(k, e);
        }
        return [...m.values()];
      },
      oldestPendingAt: async () => null,
    },
    destinationState: {
      get: async (destination, now) => {
        let s = state.get(destination);
        if (!s) {
          s = {
            destination,
            period: period(now),
            calls_used: 0,
            records_synced: 0,
            consecutive_429: 0,
            paused_until: null,
            pause_reason: null,
            last_call_at: null,
            updated_at: now,
          };
          state.set(destination, s);
        }
        if (s.period < period(now)) {
          s.period = period(now);
          s.calls_used = 0;
          s.consecutive_429 = 0;
          if (s.pause_reason === 'monthly_quota') {
            s.pause_reason = null;
            s.paused_until = null;
          }
        }
        return { ...s };
      },
      recordCallStarted: async (destination, now) => {
        await repos.destinationState.get(destination, now);
        const live = state.get(destination)!;
        live.calls_used += 1;
        live.last_call_at = now;
        return { ...live };
      },
      recordCallResult: async (destination, r) => {
        const live = state.get(destination)!;
        if (r.got429) live.consecutive_429 += 1;
        else {
          live.consecutive_429 = 0;
          live.records_synced += r.recordsCreated;
        }
        live.records_synced = Math.max(0, live.records_synced - (r.recordsDeleted ?? 0));
        live.updated_at = r.now;
        return { ...live };
      },
      pause: async (destination, p: { now: number; until: number | null; reason: DestinationPauseReason }) => {
        await repos.destinationState.get(destination, p.now);
        const live = state.get(destination)!;
        live.paused_until = p.until;
        live.pause_reason = p.reason;
      },
      resume: async (destination, _now, opts) => {
        const live = state.get(destination);
        if (live) {
          if (opts?.recordsSynced !== undefined) live.records_synced = opts.recordsSynced;
          live.paused_until = null;
          live.pause_reason = null;
        }
      },
    },
    logs: {
      append: async (e) => {
        logs.push({ ...e, id: logs.length + 1 });
      },
      listRecent: async () => logs,
    },
    funnelEvents: { insertMany: async () => undefined, countsByStep: async () => [] },
  };

  const world: FakeWorld = {
    repos,
    outbox,
    logs,
    state,
    leads,
    answerReads,
    clock,
    addLead(id, over = {}) {
      const l: LeadRow = {
        id,
        idempotency_key: `key-${id}`,
        request_hash: 'h',
        dedupe_key: `d-${id}`,
        funnel_id: 'ssd-qualification',
        funnel_version: '1.0.0',
        variant: 'default',
        age_gate_threshold: null,
        qualification_status: 'unknown',
        attorney_represented: 0,
        first_name: 'Test',
        last_name: 'Person',
        email: `${id}@example.com`,
        phone_e164: '+15550100101',
        spam_check: 'disabled',
        ip_hash: null,
        duplicate_count: 0,
        last_duplicate_at: null,
        created_at: clock.now - 5000,
        updated_at: clock.now - 5000,
        purge_after: clock.now + 1e9,
        anonymized_at: null,
        ...over,
      };
      leads.set(id, l);
      return l;
    },
    addOutbox(over) {
      const r: OutboxRow = {
        event_type: 'lead.created',
        event_id: `lead-key-${over.lead_id}`,
        dedupe_key: `${over.destination}:lead.created:${over.lead_id}`,
        status: 'pending',
        attempts: 0,
        max_attempts: 10,
        next_attempt_at: 0,
        locked_until: null,
        last_status_code: null,
        last_error: null,
        external_ref: null,
        replay_count: 0,
        created_at: clock.now - 4000 + outbox.size,
        updated_at: clock.now - 4000,
        delivered_at: null,
        ...over,
      };
      outbox.set(r.id, r);
      return r;
    },
    eraseLead(id) {
      leads.delete(id);
      for (const [k, r] of outbox) if (r.lead_id === id) outbox.delete(k);
    },
  };
  return world;
}

export function baseEnv(over: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    ASSETS: {} as Fetcher,
    ...over,
  };
}

export const airtableEnv = (over: Partial<Env> = {}): Env =>
  baseEnv({
    AIRTABLE_ENABLED: 'true',
    AIRTABLE_BASE_ID: 'appTEST',
    AIRTABLE_TABLE: 'Leads',
    AIRTABLE_TOKEN: 'pat-test',
    AIRTABLE_API_BASE: 'http://airtable.mock',
    ...over,
  });

export const metaEnv = (over: Partial<Env> = {}): Env =>
  baseEnv({
    META_ENABLED: 'true',
    META_PIXEL_ID: '1234567890',
    META_CAPI_TOKEN: 'token-test',
    META_API_BASE: 'http://meta.mock',
    ...({ PUBLIC_ORIGIN: 'https://example.workers.dev' } as object),
    ...over,
  });

export interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** Scripted fetch: each call consumes the next handler (last one repeats). */
export function mockFetch(handlers: Array<(req: Recorded) => Response | Promise<Response>>) {
  const calls: Recorded[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rec: Recorded = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: typeof init?.body === 'string' ? init.body : '',
    };
    calls.push(rec);
    const h = handlers[Math.min(calls.length - 1, handlers.length - 1)];
    if (!h) throw new Error('no handler');
    return h(rec);
  }) as typeof fetch;
  return { fn, calls };
}

export const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Airtable-like 200 response echoing the lead ids with record ids. */
export function airtableOk(req: Recorded): Response {
  const parsed = JSON.parse(req.body) as { records: Array<{ fields: { lead_id: string } }> };
  return json(200, {
    records: parsed.records.map((r, i) => ({ id: `rec${r.fields.lead_id}${i}`, fields: { lead_id: r.fields.lead_id } })),
    createdRecords: parsed.records.map((_, i) => `rec${i}`),
  });
}
