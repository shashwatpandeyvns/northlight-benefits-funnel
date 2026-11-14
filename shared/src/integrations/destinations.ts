/**
 * Outbox destinations and the field allowlists for anything that leaves D1.
 * `OUTBOX_DESTINATIONS` must match the CHECK constraint on `outbox.destination`
 * and on `destination_state.destination` (scripts/verify-schema.mjs checks the SQL side).
 */

export const OUTBOX_DESTINATIONS = ['airtable_sync', 'meta_capi', 'webhook'] as const;
export type OutboxDestination = (typeof OUTBOX_DESTINATIONS)[number];

export const OUTBOX_STATUSES = ['pending', 'processing', 'delivered', 'dead', 'cancelled'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

// ---------------------------------------------------------------------------
// Airtable Free mirror (downstream copy; D1 is the source of truth).
// Limits verified in docs/COST_VERIFICATION.md on 2026-11-14.
// ---------------------------------------------------------------------------

export const AIRTABLE_LIMITS = {
  /** API calls per workspace per calendar month (UTC) on the Free plan. */
  monthlyApiCalls: 1000,
  /** Records per base on the Free plan. */
  recordsPerBase: 1000,
  /** Records per create/update request. */
  recordsPerRequest: 10,
  /** Requests per second per base. */
  requestsPerSecond: 5,
  /** Wait Airtable asks for after a rate-limit 429. */
  rateLimitBackoffSeconds: 30,
} as const;

/** Defaults leave headroom under the hard limits. Overridable by Worker vars. */
export const AIRTABLE_DEFAULTS = {
  monthlyCallBudget: 900,
  maxRecords: 950,
} as const;

/**
 * The ONLY columns written to Airtable. Qualification answers are sensitive
 * health / benefit data and stay in D1; they are not in this list and the sync
 * job must not query `lead_answers`. `attorney_flag` is the one answer-derived
 * field mirrored (user asked for the lead to be flagged).
 */
export const AIRTABLE_FIELDS = [
  'lead_id',
  'created_at',
  'first_name',
  'last_name',
  'email',
  'phone',
  'attorney_flag',
  'variant',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'consent_version',
  'consent_at',
] as const;

export type AirtableField = (typeof AIRTABLE_FIELDS)[number];
export type AirtableLeadFields = Record<AirtableField, string | boolean | null>;

/** Field Airtable upserts on, so a retried batch cannot create duplicate records. */
export const AIRTABLE_MERGE_FIELD: AirtableField = 'lead_id';

export const DESTINATION_PAUSE_REASONS = ['rate_limit', 'monthly_quota', 'record_cap', 'manual'] as const;
export type DestinationPauseReason = (typeof DESTINATION_PAUSE_REASONS)[number];

// ---------------------------------------------------------------------------
// Meta (Pixel + Conversions API). Built DISABLED; verified against a local mock only.
// ---------------------------------------------------------------------------

export const META_ALLOWED_EVENTS = ['PageView', 'Lead'] as const;

/** Every key the CAPI event object may contain. A test must fail on any other key. */
export const META_EVENT_KEYS = ['event_name', 'event_time', 'event_id', 'action_source', 'event_source_url', 'user_data'] as const;
export const META_USER_DATA_KEYS = ['client_user_agent', 'fbp', 'fbc', 'client_ip_address'] as const;
export const META_TOP_LEVEL_KEYS = ['data', 'test_event_code'] as const;

/** The only input the Meta payload builder may receive. No answers, no contact fields. */
export interface MetaSafeInput {
  readonly eventId: string;
  readonly eventTimeSec: number;
  /** Scheme + host only, e.g. "https://example.workers.dev". */
  readonly origin: string;
  readonly userAgent: string;
  readonly fbp?: string | null;
  readonly fbc?: string | null;
  /** Only when META_SEND_IP=true. */
  readonly ip?: string | null;
}
