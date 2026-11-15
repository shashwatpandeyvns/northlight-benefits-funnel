/**
 * Data-layer contract (FROZEN, contract v1). Owned by the lead architect.
 *
 * WP-B implements these interfaces on D1 (backend/src/db/d1/**).
 * WP-C (outbox, Airtable, Meta) and WP-E (admin, export, retention) code against the
 * interfaces only and test with in-memory fakes, so all three can work in parallel.
 * Column meanings: database/schema.sql. All timestamps are epoch milliseconds (UTC).
 */
import type {
  DestinationPauseReason,
  FunnelEventName,
  OutboxDestination,
  OutboxStatus,
} from '@funnel/shared';

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface LeadRow {
  id: string;
  idempotency_key: string;
  request_hash: string;
  dedupe_key: string;
  funnel_id: string;
  funnel_version: string;
  variant: string | null;
  age_gate_threshold: number | null;
  qualification_status: 'qualified' | 'disqualified' | 'unknown';
  /** 0 | 1. Lead is kept either way; 1 means "flag for review". */
  attorney_represented: number;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone_e164: string | null;
  spam_check: 'passed' | 'unverified' | 'disabled';
  ip_hash: string | null;
  duplicate_count: number;
  last_duplicate_at: number | null;
  created_at: number;
  updated_at: number;
  purge_after: number;
  anonymized_at: number | null;
}

export interface LeadAnswerRow {
  lead_id: string;
  /** A question id from @funnel/shared, or 'start_age_gate'. */
  question_key: string;
  answer_value: string;
  step_index: number;
  created_at: number;
}

export interface ConsentRow {
  id: string;
  lead_id: string;
  consent_type: string;
  granted: number;
  text_version: string;
  consent_text: string;
  text_sha256: string;
  page_url: string | null;
  ip_address: string | null;
  user_agent: string | null;
  granted_at: number;
}

export interface AttributionRow {
  lead_id: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  fbclid: string | null;
  gclid: string | null;
  fbp: string | null;
  fbc: string | null;
  landing_url: string | null;
  referrer: string | null;
  user_agent: string | null;
  created_at: number;
}

export interface OutboxRow {
  id: string;
  lead_id: string;
  destination: OutboxDestination;
  event_type: string;
  event_id: string;
  dedupe_key: string;
  status: OutboxStatus;
  attempts: number;
  max_attempts: number;
  next_attempt_at: number;
  locked_until: number | null;
  last_status_code: number | null;
  last_error: string | null;
  external_ref: string | null;
  replay_count: number;
  created_at: number;
  updated_at: number;
  delivered_at: number | null;
}

export interface DestinationStateRow {
  destination: OutboxDestination;
  /** 'YYYY-MM' (UTC). */
  period: string;
  calls_used: number;
  records_synced: number;
  consecutive_429: number;
  paused_until: number | null;
  pause_reason: DestinationPauseReason | null;
  last_call_at: number | null;
  updated_at: number;
}

export interface NewExecutionLog {
  kind: 'delivery' | 'cron_run' | 'retention' | 'admin';
  run_id?: string | null;
  trigger_source?: 'inline' | 'cron' | 'manual' | null;
  outbox_id?: string | null;
  lead_id?: string | null;
  destination?: string | null;
  action?: string | null;
  attempt?: number | null;
  outcome: 'success' | 'retry' | 'dead' | 'skipped' | 'paused' | 'error';
  http_status?: number | null;
  duration_ms?: number | null;
  error_code?: string | null;
  /** Scrubbed and truncated by the caller. Never PII, never answers. */
  message?: string | null;
  /** Counts and ids only. */
  meta?: Record<string, unknown> | null;
  created_at: number;
}

// ---------------------------------------------------------------------------
// Lead intake (WP-B uses; WP-B implements)
// ---------------------------------------------------------------------------

export interface NewLeadBundle {
  lead: Omit<LeadRow, 'duplicate_count' | 'last_duplicate_at' | 'anonymized_at' | 'updated_at'>;
  answers: ReadonlyArray<Omit<LeadAnswerRow, 'lead_id' | 'created_at'>>;
  consents: ReadonlyArray<Omit<ConsentRow, 'lead_id'>>;
  attribution: Omit<AttributionRow, 'lead_id' | 'created_at'>;
  /** One per destination that is configured at insert time. */
  outbox: ReadonlyArray<
    Pick<OutboxRow, 'id' | 'destination' | 'event_type' | 'event_id' | 'dedupe_key' | 'next_attempt_at' | 'max_attempts'>
  >;
}

export type InsertLeadResult =
  /** Everything committed in one D1 batch. */
  | { kind: 'inserted'; leadId: string }
  /** Same Idempotency-Key seen before. Caller compares `requestHash` (equal: replay; different: 409). */
  | { kind: 'idempotency_hit'; leadId: string; requestHash: string }
  /** Same contact in this funnel under a new key. Duplicate counter was incremented; no outbox rows created. */
  | { kind: 'duplicate_contact'; leadId: string };

export interface LeadRepository {
  /** All-or-nothing. Throws only on storage failure (caller answers 503 STORAGE_UNAVAILABLE). */
  insertLeadBundle(bundle: NewLeadBundle): Promise<InsertLeadResult>;
  /** For the per-IP rate limit. */
  countLeadsByIpHashSince(ipHash: string, sinceMs: number): Promise<number>;
}

// ---------------------------------------------------------------------------
// Narrow read views for outbound payload builders (WP-C uses; WP-B implements).
// The types are the privacy barrier: no view except WebhookLeadView can carry answers.
// ---------------------------------------------------------------------------

/** Meta CAPI input source. No contact fields, no answers, no variant, no UTM. */
export interface MetaLeadView {
  lead_id: string;
  /** Submission time, reused on every retry. */
  created_at: number;
  user_agent: string | null;
  fbp: string | null;
  fbc: string | null;
  /** Consent-evidence IP. Populated only when the caller asks for it (META_SEND_IP=true). */
  ip_address: string | null;
}

/** Airtable mirror input source. Must not include anything from `lead_answers`. */
export interface AirtableLeadView {
  lead_id: string;
  created_at: number;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone_e164: string | null;
  attorney_represented: number;
  variant: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  consent_version: string | null;
  consent_at: number | null;
}

export interface LeadDetail {
  lead: LeadRow;
  answers: LeadAnswerRow[];
  consents: ConsentRow[];
  attribution: AttributionRow | null;
  outbox: OutboxRow[];
}

export interface LeadListFilter {
  from?: number;
  to?: number;
  funnel_id?: string;
  variant?: string;
  attorney_represented?: 0 | 1;
  limit: number;
  /** Opaque keyset cursor returned by the previous page. */
  cursor?: string | null;
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface ExpiredLeadCursor {
  purge_after: number;
  id: string;
}

export interface ExpiredLead extends ExpiredLeadCursor {
  airtable: Array<Pick<OutboxRow, 'id' | 'status' | 'external_ref'>>;
}

export interface LeadReadRepository {
  getMetaView(leadId: string, opts: { includeIp: boolean }): Promise<MetaLeadView | null>;
  /** Missing leads (erased meanwhile) are simply absent from the result. */
  getAirtableViews(leadIds: readonly string[]): Promise<AirtableLeadView[]>;
  getLeadDetail(leadId: string): Promise<LeadDetail | null>;
  listLeads(filter: LeadListFilter): Promise<Page<LeadRow>>;
  /** Hard delete with cascade. Returns false when the lead does not exist. */
  deleteLead(leadId: string): Promise<boolean>;
  /**
   * Retention: anonymize leads past `purge_after`. `dryRun` only counts.
   * With `leadIds`, only those leads are considered (still only if expired and not yet anonymized), and their
   * `airtable_sync` outbox rows are deleted in the same batch: the mirrored record was removed by the caller, and a
   * pending row must not later push an anonymized record to Airtable.
   */
  purgeExpired(opts: { now: number; dryRun: boolean; limit: number; leadIds?: readonly string[] }): Promise<{ leads: number }>;
  /**
   * Retention: expired, not yet anonymized leads in (purge_after, id) order after the keyset `after`, each with its
   * airtable_sync outbox rows (status and record id), so the caller can delete the Airtable record first.
   */
  listExpired(opts: { now: number; limit: number; after?: ExpiredLeadCursor | null }): Promise<ExpiredLead[]>;
  /**
   * Prunes execution logs, funnel events and delivered outbox rows older than `olderThan`.
   * `outbox` counts delivered outbox rows (dead, pending and cancelled rows are never pruned).
   * `airtable_sync` rows are never pruned: they hold the Airtable record id that erasure needs, and they
   * go away with the lead (deleteLead).
   * Repositories that predate outbox pruning may omit it.
   */
  pruneLogsAndEvents(opts: { olderThan: number; dryRun: boolean }): Promise<{ logs: number; events: number; outbox?: number }>;
}

// ---------------------------------------------------------------------------
// Outbox (WP-C and WP-E use; WP-B implements)
// ---------------------------------------------------------------------------

export interface ClaimOptions {
  now: number;
  limit: number;
  /** Lease length. A crashed run's rows become claimable again after this. */
  leaseMs: number;
  destinations: readonly OutboxDestination[];
  /** Restrict to one lead (inline attempt right after commit). */
  leadId?: string;
}

export interface OutboxListFilter {
  status?: OutboxStatus;
  destination?: OutboxDestination;
  lead_id?: string;
  from?: number;
  to?: number;
  limit: number;
  cursor?: string | null;
}

export type ReplayResult = 'replayed' | 'not_found' | 'invalid_state';

/** The claim a run holds on a row: the `attempts` and `locked_until` values claimDue returned. */
export type OutboxClaim = Pick<OutboxRow, 'attempts' | 'locked_until'>;

export interface OutboxRepository {
  /**
   * Atomically moves due rows (status 'pending' with next_attempt_at <= now, or 'processing'
   * with an expired lease) to 'processing', sets the lease, increments `attempts`, and returns
   * them oldest first. A row is returned to at most one concurrent caller.
   */
  claimDue(opts: ClaimOptions): Promise<OutboxRow[]>;
  /**
   * The mark* writes are fenced on the claim: they apply only while the row is still 'processing' with the
   * `attempts` and `locked_until` values returned by claimDue. A run whose lease expired and whose row was
   * re-claimed (or already finished by another run) changes nothing. Returns true when the write applied.
   */
  markDelivered(id: string, r: { now: number; statusCode: number | null; externalRef?: string | null; claim: OutboxClaim }): Promise<boolean>;
  /** Back to 'pending' for a later attempt. The attempt consumed at claim time stays consumed. */
  markRetry(id: string, r: { now: number; nextAttemptAt: number; statusCode: number | null; error: string | null; claim: OutboxClaim }): Promise<boolean>;
  markDead(id: string, r: { now: number; statusCode: number | null; error: string | null; claim: OutboxClaim }): Promise<boolean>;
  markCancelled(id: string, r: { now: number; reason: string; claim: OutboxClaim }): Promise<boolean>;
  /**
   * Back to 'pending' at `nextAttemptAt` and GIVES BACK the attempt consumed at claim time
   * (attempts = max(attempts - 1, 0)). Used when a destination pause (Airtable quota or
   * rate limit) stops a batch: waiting for the quota must not burn retries.
   * Fenced like the mark* writes: each row is deferred only while it is still 'processing' with the claimed
   * `attempts` and `locked_until`. Returns how many rows were deferred.
   */
  defer(rows: ReadonlyArray<{ id: string } & OutboxClaim>, r: { now: number; nextAttemptAt: number }): Promise<number>;
  /** Allowed from 'dead', 'cancelled', 'pending'; with `force` also from 'delivered'. Resets attempts. */
  replay(id: string, opts: { now: number; force: boolean }): Promise<ReplayResult>;
  replayMany(filter: Omit<OutboxListFilter, 'cursor'>, now: number): Promise<number>;
  list(filter: OutboxListFilter): Promise<Page<OutboxRow>>;
  countByStatus(): Promise<Array<{ destination: OutboxDestination; status: OutboxStatus; n: number }>>;
  oldestPendingAt(): Promise<number | null>;
}

// ---------------------------------------------------------------------------
// Destination quota and pause state (WP-C and WP-E use; WP-B implements)
// ---------------------------------------------------------------------------

export interface DestinationStateRepository {
  /**
   * Returns the row, creating it if missing. If `period` is older than the current UTC month
   * it is rolled over: calls_used = 0, consecutive_429 = 0, and a 'monthly_quota' pause is cleared.
   */
  get(destination: OutboxDestination, now: number): Promise<DestinationStateRow>;
  /** Call BEFORE the HTTP request so a crash cannot under-count. Increments calls_used. */
  recordCallStarted(destination: OutboxDestination, now: number): Promise<DestinationStateRow>;
  recordCallResult(
    destination: OutboxDestination,
    /** `recordsDeleted` (erasure or retention removed mirrored records) decrements records_synced, never below 0. */
    r: { now: number; got429: boolean; recordsCreated: number; recordsDeleted?: number },
  ): Promise<DestinationStateRow>;
  pause(destination: OutboxDestination, p: { now: number; until: number | null; reason: DestinationPauseReason }): Promise<void>;
  /**
   * Clears the pause and makes deferred rows due. `recordsSynced` sets the record counter, for an operator who
   * freed space in the Airtable base after a `record_cap` pause (otherwise the next run would pause again).
   */
  resume(destination: OutboxDestination, now: number, opts?: { recordsSynced?: number }): Promise<void>;
}

// ---------------------------------------------------------------------------
// Logs and first-party events
// ---------------------------------------------------------------------------

export interface LogRepository {
  append(entry: NewExecutionLog): Promise<void>;
  listRecent(filter: { kind?: NewExecutionLog['kind']; outbox_id?: string; trigger_source?: NonNullable<NewExecutionLog['trigger_source']>; limit: number }): Promise<Array<NewExecutionLog & { id: number }>>;
}

export interface NewFunnelEvent {
  session_id: string;
  funnel_id: string;
  funnel_version: string;
  variant: string | null;
  name: FunnelEventName;
  step_key: string | null;
  step_index: number | null;
  occurred_at: number;
  created_at: number;
}

export interface FunnelEventRepository {
  insertMany(events: readonly NewFunnelEvent[]): Promise<void>;
  countsByStep(filter: { from?: number; to?: number }): Promise<Array<{ variant: string | null; name: FunnelEventName; step_key: string | null; n: number }>>;
}

export interface Repositories {
  leads: LeadRepository;
  leadReads: LeadReadRepository;
  outbox: OutboxRepository;
  destinationState: DestinationStateRepository;
  logs: LogRepository;
  funnelEvents: FunnelEventRepository;
}
