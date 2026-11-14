/** Worker bindings, vars and secrets. Vars arrive as strings. See backend/wrangler.toml and .env.example. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;

  APP_VERSION?: string;

  // secrets
  ADMIN_TOKEN?: string;
  DEDUPE_PEPPER?: string;
  AIRTABLE_TOKEN?: string;
  META_CAPI_TOKEN?: string;
  LEAD_WEBHOOK_SECRET?: string;
  TURNSTILE_SECRET?: string;
  /** Optional Slack-compatible incoming webhook for failure alerts. Off when unset. */
  SLACK_WEBHOOK_URL?: string;

  // Meta (ships disabled)
  META_ENABLED?: string;
  META_PIXEL_ID?: string;
  META_API_BASE?: string;
  META_TEST_EVENT_CODE?: string;
  META_SEND_IP?: string;

  // Airtable mirror
  AIRTABLE_ENABLED?: string;
  AIRTABLE_BASE_ID?: string;
  AIRTABLE_TABLE?: string;
  AIRTABLE_API_BASE?: string;
  AIRTABLE_MONTHLY_CALL_BUDGET?: string;
  AIRTABLE_MAX_RECORDS?: string;

  LEAD_WEBHOOK_URL?: string;
  TURNSTILE_SITE_KEY?: string;
  /** "true" = reject when Turnstile cannot be verified (verifier down). Default fail-open. See docs/SECURITY_PRIVACY.md. */
  TURNSTILE_FAIL_CLOSED?: string;

  RETENTION_DAYS?: string;
  LOG_RETENTION_DAYS?: string;
  OUTBOX_BATCH_SIZE?: string;
  OUTBOX_MAX_ATTEMPTS?: string;

  // site origin (used for Meta event_source_url) and API guards
  PUBLIC_ORIGIN?: string;
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SEC?: string;
  FUNNEL_EVENTS_ENABLED?: string;
  /** POST /api/events per-IP limit (best effort, per Worker isolate). */
  EVENTS_RATE_LIMIT_MAX?: string;
  EVENTS_RATE_LIMIT_WINDOW_SEC?: string;
}
