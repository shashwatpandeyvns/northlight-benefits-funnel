-- Migration 0001_init
-- Initial schema. Mirrors database/schema.sql, which carries the column comments.
-- Keep both in sync: `npm run verify:schema` loads both into SQLite and fails on any difference.
-- Apply: wrangler d1 migrations apply DB --local   (or --remote). Not yet applied to any Cloudflare D1.
-- Conventions: ids are UUID text; *_at columns are INTEGER epoch milliseconds (UTC).
-- Qualification answers live only in lead_answers (sensitive; D1 only).

CREATE TABLE leads (
  id                    TEXT PRIMARY KEY,
  idempotency_key       TEXT NOT NULL,
  request_hash          TEXT NOT NULL,
  dedupe_key            TEXT NOT NULL,
  funnel_id             TEXT NOT NULL,
  funnel_version        TEXT NOT NULL,
  variant               TEXT,
  age_gate_threshold    INTEGER,
  qualification_status  TEXT NOT NULL DEFAULT 'unknown'
                        CHECK (qualification_status IN ('qualified','disqualified','unknown')),
  attorney_represented  INTEGER NOT NULL DEFAULT 0
                        CHECK (attorney_represented IN (0,1)),
  first_name            TEXT,
  last_name             TEXT,
  email                 TEXT,
  phone_e164            TEXT,
  spam_check            TEXT NOT NULL DEFAULT 'unverified'
                        CHECK (spam_check IN ('passed','unverified','disabled')),
  ip_hash               TEXT,
  duplicate_count       INTEGER NOT NULL DEFAULT 0,
  last_duplicate_at     INTEGER,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  purge_after           INTEGER NOT NULL,
  anonymized_at         INTEGER
);

CREATE UNIQUE INDEX ux_leads_idempotency ON leads (idempotency_key);
CREATE UNIQUE INDEX ux_leads_dedupe      ON leads (funnel_id, dedupe_key);
CREATE INDEX ix_leads_created            ON leads (created_at);
CREATE INDEX ix_leads_funnel_created     ON leads (funnel_id, created_at);
CREATE INDEX ix_leads_purge              ON leads (purge_after) WHERE anonymized_at IS NULL;
CREATE INDEX ix_leads_email              ON leads (email);
CREATE INDEX ix_leads_phone              ON leads (phone_e164);
CREATE INDEX ix_leads_ip_created         ON leads (ip_hash, created_at);
CREATE INDEX ix_leads_attorney           ON leads (attorney_represented, created_at);

CREATE TABLE lead_answers (
  lead_id       TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  question_key  TEXT NOT NULL,
  answer_value  TEXT NOT NULL,
  step_index    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (lead_id, question_key)
);

CREATE INDEX ix_lead_answers_question ON lead_answers (question_key, answer_value);

CREATE TABLE consents (
  id            TEXT PRIMARY KEY,
  lead_id       TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  consent_type  TEXT NOT NULL,
  granted       INTEGER NOT NULL CHECK (granted IN (0,1)),
  text_version  TEXT NOT NULL,
  consent_text  TEXT NOT NULL,
  text_sha256   TEXT NOT NULL,
  page_url      TEXT,
  ip_address    TEXT,
  user_agent    TEXT,
  granted_at    INTEGER NOT NULL,
  UNIQUE (lead_id, consent_type)
);

CREATE INDEX ix_consents_lead ON consents (lead_id);

CREATE TABLE attribution (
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
  user_agent    TEXT,
  created_at    INTEGER NOT NULL
);

CREATE INDEX ix_attribution_campaign ON attribution (utm_source, utm_campaign);

CREATE TABLE outbox (
  id               TEXT PRIMARY KEY,
  lead_id          TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  destination      TEXT NOT NULL CHECK (destination IN ('airtable_sync','meta_capi','webhook')),
  event_type       TEXT NOT NULL,
  event_id         TEXT NOT NULL,
  dedupe_key       TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','processing','delivered','dead','cancelled')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL DEFAULT 10,
  next_attempt_at  INTEGER NOT NULL,
  locked_until     INTEGER,
  last_status_code INTEGER,
  last_error       TEXT,
  external_ref     TEXT,
  replay_count     INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  delivered_at     INTEGER
);

CREATE UNIQUE INDEX ux_outbox_dedupe ON outbox (dedupe_key);
CREATE INDEX ix_outbox_due           ON outbox (status, next_attempt_at);
CREATE INDEX ix_outbox_lease         ON outbox (locked_until) WHERE status = 'processing';
CREATE INDEX ix_outbox_lead          ON outbox (lead_id);
CREATE INDEX ix_outbox_dest_status   ON outbox (destination, status, created_at);

CREATE TABLE destination_state (
  destination      TEXT PRIMARY KEY CHECK (destination IN ('airtable_sync','meta_capi','webhook')),
  period           TEXT NOT NULL,
  calls_used       INTEGER NOT NULL DEFAULT 0,
  records_synced   INTEGER NOT NULL DEFAULT 0,
  consecutive_429  INTEGER NOT NULL DEFAULT 0,
  paused_until     INTEGER,
  pause_reason     TEXT CHECK (pause_reason IS NULL OR pause_reason IN ('rate_limit','monthly_quota','record_cap','manual')),
  last_call_at     INTEGER,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE execution_logs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('delivery','cron_run','retention','admin')),
  run_id        TEXT,
  trigger_source TEXT CHECK (trigger_source IN ('inline','cron','manual')),
  outbox_id     TEXT,
  lead_id       TEXT,
  destination   TEXT,
  action        TEXT,
  attempt       INTEGER,
  outcome       TEXT NOT NULL CHECK (outcome IN ('success','retry','dead','skipped','paused','error')),
  http_status   INTEGER,
  duration_ms   INTEGER,
  error_code    TEXT,
  message       TEXT,
  meta_json     TEXT CHECK (meta_json IS NULL OR json_valid(meta_json)),
  created_at    INTEGER NOT NULL
);

CREATE INDEX ix_logs_created ON execution_logs (created_at);
CREATE INDEX ix_logs_outbox  ON execution_logs (outbox_id, created_at);
CREATE INDEX ix_logs_kind    ON execution_logs (kind, created_at);

CREATE TABLE funnel_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id      TEXT NOT NULL,
  funnel_id       TEXT NOT NULL,
  funnel_version  TEXT NOT NULL,
  variant         TEXT,
  name            TEXT NOT NULL CHECK (name IN (
                    'funnel_view','step_view','step_complete','email_view','contact_view',
                    'submit_attempt','submit_success','submit_error','result_view')),
  step_key        TEXT,
  step_index      INTEGER,
  occurred_at     INTEGER NOT NULL,
  created_at      INTEGER NOT NULL
);

CREATE INDEX ix_events_created ON funnel_events (created_at);
CREATE INDEX ix_events_funnel  ON funnel_events (funnel_id, variant, name, created_at);
CREATE INDEX ix_events_session ON funnel_events (session_id);
