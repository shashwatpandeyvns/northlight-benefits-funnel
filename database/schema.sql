-- Canonical schema snapshot for Cloudflare D1 (SQLite dialect).
-- Must stay identical in effect to the ordered contents of /migrations
-- (checked by `npm run verify:schema`, which loads both into SQLite and compares them).
-- Conventions: ids are UUID text; *_at columns are INTEGER epoch milliseconds (UTC).
-- Foreign keys are enforced by D1 by default (ASSUMPTION A-17, to be proven by WP-B integration tests).
--
-- Data placement rule (user decision 2026-11-14): D1 is the source of truth.
-- Qualification answers are sensitive health / benefit data and exist ONLY in
-- `lead_answers`. They are never copied to Airtable, Meta, logs or the outbox.

-- ---------------------------------------------------------------------------
-- leads: one row per accepted, de-duplicated contact submission.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leads (
  id                    TEXT PRIMARY KEY,
  idempotency_key       TEXT NOT NULL,              -- client UUID (Idempotency-Key header)
  request_hash          TEXT NOT NULL,              -- SHA-256 hex of canonical validated body
  dedupe_key            TEXT NOT NULL,              -- HMAC-SHA256(pepper, funnel_id|email_norm|phone_e164); 'purged:<id>' after anonymization
  funnel_id             TEXT NOT NULL,
  funnel_version        TEXT NOT NULL,
  variant               TEXT,                       -- headline variant key: 'default', 'p12', ...
  age_gate_threshold    INTEGER,                    -- age shown in the start question (?f= override, default 40)
  qualification_status  TEXT NOT NULL DEFAULT 'unknown'  -- always 'unknown' in v1: the flow has no disqualification rule
                        CHECK (qualification_status IN ('qualified','disqualified','unknown')),
  attorney_represented  INTEGER NOT NULL DEFAULT 0  -- 1 = answered Yes to the attorney question. Lead is KEPT and flagged, not rejected.
                        CHECK (attorney_represented IN (0,1)),
  first_name            TEXT,
  last_name             TEXT,
  email                 TEXT,                       -- normalized lowercase
  phone_e164            TEXT,
  spam_check            TEXT NOT NULL DEFAULT 'unverified'
                        CHECK (spam_check IN ('passed','unverified','disabled')),
  ip_hash               TEXT,                       -- HMAC of client IP (rate limiting / abuse review)
  duplicate_count       INTEGER NOT NULL DEFAULT 0,
  last_duplicate_at     INTEGER,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  purge_after           INTEGER NOT NULL,           -- retention deadline
  anonymized_at         INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_leads_idempotency ON leads (idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS ux_leads_dedupe      ON leads (funnel_id, dedupe_key);
CREATE INDEX IF NOT EXISTS ix_leads_created            ON leads (created_at);
CREATE INDEX IF NOT EXISTS ix_leads_funnel_created     ON leads (funnel_id, created_at);
CREATE INDEX IF NOT EXISTS ix_leads_purge              ON leads (purge_after) WHERE anonymized_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_leads_email              ON leads (email);
CREATE INDEX IF NOT EXISTS ix_leads_phone              ON leads (phone_e164);
CREATE INDEX IF NOT EXISTS ix_leads_ip_created         ON leads (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS ix_leads_attorney           ON leads (attorney_represented, created_at);

-- ---------------------------------------------------------------------------
-- lead_answers: the visitor's answers. SENSITIVE (benefits, medical care,
-- attorney firm, gender, age range, marital status). D1 only.
-- One row per answered question on the visitor's path (9 to 19 of the 22
-- question ids) plus one row for the start screen ('start_age_gate').
-- Never read by the Meta payload builder or the Airtable sync job.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS lead_answers (
  lead_id       TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  question_key  TEXT NOT NULL,                      -- question id from shared flow data, or 'start_age_gate'
  answer_value  TEXT NOT NULL,                      -- option value (stable slug), not the display label
  step_index    INTEGER NOT NULL,                   -- 0 = start screen, then position on the visitor's path
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (lead_id, question_key)
);

CREATE INDEX IF NOT EXISTS ix_lead_answers_question ON lead_answers (question_key, answer_value);

-- ---------------------------------------------------------------------------
-- consents: evidence of what the visitor agreed to, exactly as shown.
-- This is the only consent record (no TrustedForm / Jornaya, user decision).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consents (
  id            TEXT PRIMARY KEY,
  lead_id       TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  consent_type  TEXT NOT NULL,                      -- 'contact_tcpa'
  granted       INTEGER NOT NULL CHECK (granted IN (0,1)),
  text_version  TEXT NOT NULL,
  consent_text  TEXT NOT NULL,                      -- resolved server-side from the shared registry
  text_sha256   TEXT NOT NULL,
  page_url      TEXT,
  ip_address    TEXT,                               -- raw IP kept only here, as consent evidence
  user_agent    TEXT,
  granted_at    INTEGER NOT NULL,
  UNIQUE (lead_id, consent_type)
);

CREATE INDEX IF NOT EXISTS ix_consents_lead ON consents (lead_id);

-- ---------------------------------------------------------------------------
-- attribution: marketing source data, 1:1 with lead.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attribution (
  lead_id       TEXT PRIMARY KEY REFERENCES leads (id) ON DELETE CASCADE,
  utm_source    TEXT,
  utm_medium    TEXT,
  utm_campaign  TEXT,
  utm_content   TEXT,
  utm_term      TEXT,
  fbclid        TEXT,
  gclid         TEXT,
  fbp           TEXT,
  fbc           TEXT,
  landing_url   TEXT,
  referrer      TEXT,
  user_agent    TEXT,                               -- needed to render the CAPI event after the request ends
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_attribution_campaign ON attribution (utm_source, utm_campaign);

-- ---------------------------------------------------------------------------
-- outbox: integration events. No PII and no answers: payloads are rendered at
-- delivery time from the lead by destination-specific builders.
-- Destinations: 'airtable_sync' (Airtable Free mirror, batched 10 rows per API
-- call, cron only), 'meta_capi' (built disabled), 'webhook' (optional).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS outbox (
  id               TEXT PRIMARY KEY,
  lead_id          TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  destination      TEXT NOT NULL CHECK (destination IN ('airtable_sync','meta_capi','webhook')),
  event_type       TEXT NOT NULL,                   -- 'lead.created'
  event_id         TEXT NOT NULL,                   -- 'lead-<idempotency key>'; shared with the browser Pixel
  dedupe_key       TEXT NOT NULL,                   -- destination:event_type:lead_id
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','processing','delivered','dead','cancelled')),
  attempts         INTEGER NOT NULL DEFAULT 0,      -- NOT incremented when a destination pause defers the row
  max_attempts     INTEGER NOT NULL DEFAULT 10,
  next_attempt_at  INTEGER NOT NULL,
  locked_until     INTEGER,                         -- lease expiry while 'processing'
  last_status_code INTEGER,
  last_error       TEXT,                            -- scrubbed, truncated to 500 chars
  external_ref     TEXT,                            -- id returned by the destination (Airtable record id)
  replay_count     INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  delivered_at     INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_outbox_dedupe ON outbox (dedupe_key);
CREATE INDEX IF NOT EXISTS ix_outbox_due           ON outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS ix_outbox_lease         ON outbox (locked_until) WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS ix_outbox_lead          ON outbox (lead_id);
CREATE INDEX IF NOT EXISTS ix_outbox_dest_status   ON outbox (destination, status, created_at);

-- ---------------------------------------------------------------------------
-- destination_state: per-destination quota counters and pause switch.
-- Used by the Airtable mirror to stay inside the Free plan (1,000 API calls per
-- workspace per month, 1,000 records per base) and to stop calling until the
-- month resets WITHOUT consuming outbox attempts. One row per destination.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS destination_state (
  destination      TEXT PRIMARY KEY CHECK (destination IN ('airtable_sync','meta_capi','webhook')),
  period           TEXT NOT NULL,                   -- 'YYYY-MM' (UTC) the call counter belongs to
  calls_used       INTEGER NOT NULL DEFAULT 0,      -- API calls made in `period` (successful or not)
  records_synced   INTEGER NOT NULL DEFAULT 0,      -- records created in the destination, all time
  consecutive_429  INTEGER NOT NULL DEFAULT 0,
  paused_until     INTEGER,                         -- NULL = not paused; no call is made before this time
  pause_reason     TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('rate_limit','monthly_quota','record_cap','manual')),
  last_call_at     INTEGER,
  updated_at       INTEGER NOT NULL
);

-- ---------------------------------------------------------------------------
-- execution_logs: append-only audit of delivery attempts, cron runs, retention
-- runs and admin actions. Must never contain PII or answers.
-- lead_id / outbox_id are plain references (no FK) so logs survive erasure.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS execution_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('delivery','cron_run','retention','admin')),
  run_id        TEXT,                               -- groups rows of one processor run
  trigger_source TEXT CHECK (trigger_source IN ('inline','cron','manual')),
  outbox_id     TEXT,
  lead_id       TEXT,
  destination   TEXT,
  action        TEXT,                               -- admin action name, e.g. 'export', 'replay', 'erase'
  attempt       INTEGER,
  outcome       TEXT NOT NULL CHECK (outcome IN ('success','retry','dead','skipped','paused','error')),
  http_status   INTEGER,
  duration_ms   INTEGER,
  error_code    TEXT,
  message       TEXT,                               -- scrubbed, truncated
  meta_json     TEXT CHECK (meta_json IS NULL OR json_valid(meta_json)),  -- counts etc., no PII
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_logs_created ON execution_logs (created_at);
CREATE INDEX IF NOT EXISTS ix_logs_outbox  ON execution_logs (outbox_id, created_at);
CREATE INDEX IF NOT EXISTS ix_logs_kind    ON execution_logs (kind, created_at);

-- ---------------------------------------------------------------------------
-- funnel_events: first-party funnel analytics. Session-scoped, no lead link,
-- no answer values, no contact data. `name` list must match FUNNEL_EVENT_NAMES
-- in shared/src/schemas/events.ts.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS funnel_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id      TEXT NOT NULL,
  funnel_id       TEXT NOT NULL,
  funnel_version  TEXT NOT NULL,
  variant         TEXT,
  name            TEXT NOT NULL CHECK (name IN (
                    'funnel_view','step_view','step_complete','email_view','contact_view',
                    'submit_attempt','submit_success','submit_error','result_view')),
  step_key        TEXT,                             -- 'start', a question id, 'email', 'contact', 'result'
  step_index      INTEGER,
  occurred_at     INTEGER NOT NULL,
  created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_events_created ON funnel_events (created_at);
CREATE INDEX IF NOT EXISTS ix_events_funnel  ON funnel_events (funnel_id, variant, name, created_at);
CREATE INDEX IF NOT EXISTS ix_events_session ON funnel_events (session_id);
