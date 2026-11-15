# ARCHITECTURE

Updated 2026-11-14 for the user decisions (DECISIONS D-021 to D-030): Airtable Free mirror added, Meta built disabled, repository layout `shared/`, `frontend/`, `backend/`, `tests/`. Free-tier limits are in docs/COST_VERIFICATION.md; remaining "TO VERIFY" notes below point there.

Build state (2026-11-15): implemented and deployed on the Cloudflare Workers free tier at https://shashwat-funnel.funnel-backend.workers.dev (`docs/DEPLOYMENT.md`). Airtable sync is verified live; Meta is implemented, mock-verified only and not verified live (pending token). Sections 3 to 4a describe the implemented behavior.

## 1. Options compared

### Architecture A - Serverless code (selected)
One Cloudflare Worker serves the built SPA (static assets) and a Hono API under `/api/*`. D1 stores everything and is the source of truth. A transactional outbox plus a Cron Trigger mirrors leads to Airtable Free in batches and delivers events to Meta CAPI (built disabled) and an optional lead webhook.

### Architecture B - No-code/low-code automation
Static page (any free host) posts the form to an automation layer (Google Apps Script web app writing to Google Sheets, or a hosted automation tool's free tier, or self-hosted n8n) which fans out to Meta and a CRM.

| Criterion | A: Worker + D1 + outbox | B: Automation (Apps Script / Make / Zapier / n8n) |
|-----------|-------------------------|---------------------------------------------------|
| Zero cost, no card | Yes on free plan; limits TO VERIFY | Apps Script: yes. Hosted automation free tiers: operation caps, some features paid. Self-hosted n8n needs a server: violates constraint. |
| Persist-before-integrate guarantee | Enforced in code: one D1 batch commits lead + outbox before any outbound call | Weak: the automation run is the persistence; a failed scenario step can drop or half-write a lead |
| Idempotency and dedupe | Unique indexes in DB, deterministic behavior | Manual lookups in a sheet; race-prone |
| Retry, backoff, dead-letter, replay | First-class (outbox table, cron, admin replay) | Vendor-specific, limited on free tiers, hard to audit |
| Privacy control of Meta payload | Allowlist builder under test | Easy to map a sensitive field into a module by mistake; vendor also processes health-adjacent data |
| Data residency of sensitive answers | One processor (Cloudflare) | Additional processors (Google, automation vendor) |
| Testability / CI | Unit, integration, E2E, failure injection locally | Mostly manual |
| Latency for the visitor | Single same-origin request | Apps Script cold starts and redirects; slower |
| Build effort | Higher | Lower |
| Lock-in | Moderate (Workers/D1 APIs; SQL is portable) | High (scenario definitions) |

### Selection rationale
A is selected. The hard requirements (persist before integrations, idempotency, dedupe, backoff, dead-letter, replay, export, retention, provable exclusion of sensitive data from Meta) are properties of code and schema we control and can test. B either breaks the no-server/no-paid constraint or cannot give those guarantees. B is retained only as an optional consumer: a Google Apps Script/Sheets endpoint or an n8n workflow can be plugged in as the outbox `webhook` destination without changing the core. The brief's "automation layer into a structured database" is met by the Worker outbox feeding D1 and the Airtable mirror.

## 2. Component view

```mermaid
flowchart LR
  subgraph Browser
    SPA[React SPA<br/>flow data from shared package]
    PX[Meta Pixel<br/>DISABLED by default]
  end
  subgraph CF[Cloudflare Worker - single deployment]
    ASSETS[Static assets<br/>frontend/dist]
    API[Hono API /api/*]
    PROC[Outbox processor]
    CRON[Cron Trigger<br/>scheduled handler]
    RET[Retention job]
  end
  D1[(Cloudflare D1)]
  META[Meta Conversions API<br/>disabled, mock-verified only]
  AT[Airtable Free<br/>mirror, no answers]
  WH[Lead webhook<br/>optional CRM / Sheet]
  TS[Turnstile siteverify]
  ADMIN[Operator<br/>curl / scripts]

  SPA -->|GET| ASSETS
  SPA -->|POST /api/leads, /api/events| API
  SPA -.-> PX
  API -->|1. atomic batch| D1
  API -.->|2. waitUntil after commit| PROC
  API -.->|fail-open check| TS
  CRON --> PROC
  CRON --> RET
  PROC -->|claim / update| D1
  PROC -->|generic event only| META
  PROC -->|cron only, 10 records per call| AT
  PROC -->|signed payload| WH
  RET --> D1
  ADMIN -->|Bearer token| API
```

Why one Worker rather than Pages + separate API: same origin (no CORS, simpler CSP), one deploy, and Cron Triggers attach to Workers. Static asset and request limits: TO VERIFY (see docs/COST_VERIFICATION.md).

## 3. Lead submission data flow

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API (Worker)
  participant DB as D1
  participant P as Outbox processor
  participant M as Meta CAPI
  participant W as Webhook

  B->>A: POST /api/leads (Idempotency-Key, start, answers, contact, consents, attribution)
  A->>A: validate (schema + answer path), honeypot, Turnstile (fail-open), consent check, normalize, compute request_hash + dedupe_key + attorney flag
  A->>DB: batch INSERT lead + answers + consents + attribution + outbox rows (one transaction)
  alt unique violation
    A->>DB: look up by idempotency_key, else by dedupe_key
    A-->>B: 200 accepted (replay or duplicate, indistinguishable)
  else committed
    A-->>B: 200 accepted
    A-)P: ctx.waitUntil(process outbox rows for this lead)
  end
  B->>B: show result screen; fbq Lead with eventID = event_id (only if Meta is enabled)
  P->>DB: claim rows (status=processing, lease)
  P->>M: Lead event (event_id, UA, fbp/fbc only)
  P->>W: lead.created (signed)
  P->>DB: delivered | pending(next_attempt_at) | dead + execution_logs
  Note over P,DB: Cron re-runs the same processor for anything pending or lease-expired, and is the only trigger for the Airtable batch
```

Invariant: no outbound integration call happens before step 3 commits. If step 3 fails the client gets 503 and retries with the same key; nothing was sent anywhere.

## 4. Outbox state machine

```mermaid
stateDiagram-v2
  [*] --> pending: inserted with lead (same transaction)
  pending --> processing: claimed (lease set, attempts+1)
  processing --> delivered: 2xx
  processing --> pending: retryable failure, next_attempt_at = now + backoff
  processing --> dead: permanent failure or attempts == max_attempts
  processing --> pending: lease expired (worker crashed)
  dead --> pending: manual replay (attempts reset)
  pending --> cancelled: lead erased / destination disabled
  processing --> pending: destination paused (deferred, attempt given back)
  delivered --> [*]
  cancelled --> [*]
```

Delivery semantics: at-least-once. Receivers dedupe on `event_id` (Meta), `X-Event-Id` (webhook) or the upsert key `lead_id` (Airtable).

Backoff: `delay = min(BASE * 2^(attempt-1), CAP)` with +/-20% jitter. Defaults `BASE=30s`, `CAP=6h`, `max_attempts=10`. Effective minimum delay is bounded by the cron interval. Cron frequency and per-invocation subrequest/CPU budgets: TO VERIFY (see docs/COST_VERIFICATION.md); batch size is a config value sized from those limits.

Failure classification:
- Retryable: network error, timeout, HTTP 408, 429, 5xx.
- Permanent (straight to `dead`): other 4xx, payload build error, destination misconfigured.
- Skipped (`cancelled`): destination not configured at processing time.

## 4a. Airtable Free mirror (destination `airtable_sync`)

Limits (docs/COST_VERIFICATION.md, verified 2026-11-14): 1,000 API calls per workspace per calendar month, 1,000 records per base, 10 records per create or update request, 5 requests per second per base; a 429 asks for a 30 s wait; over the monthly limit calls are blocked until the month resets.

Rules (DECISIONS D-021, D-026, D-028):
1. D1 is the source of truth. The mirror is one-way and may lag. Intake, export and the admin API never depend on it.
2. Cron only, never inline. Each cron run makes at most one Airtable request carrying up to 10 leads. 1,000 leads therefore cost about 100 calls.
3. The request is an upsert keyed on `lead_id`, so a retry after a timeout cannot create a duplicate record. Upsert behavior is UNVERIFIED against live Airtable (no account is used in this project).
4. Only the fields in `AIRTABLE_FIELDS` (`shared/src/integrations/destinations.ts`) are sent: contact, attribution, consent version and time, attorney flag. The sync reads the `AirtableLeadView` type and never touches `lead_answers`.
5. Quota state lives in D1 table `destination_state`: calls used in the current UTC month, records synced, consecutive 429 count, `paused_until`, `pause_reason`.

```mermaid
stateDiagram-v2
  [*] --> active
  active --> rate_limited: HTTP 429 (first or second in a row), pause 60 s
  rate_limited --> active: pause elapsed
  active --> month_paused: calls_used >= budget (900)
  active --> month_paused: 429 that names the monthly limit, or third 429 in a row
  month_paused --> active: first run in the next UTC month (counter reset)
  active --> cap_paused: records_synced >= record cap (950)
  cap_paused --> active: operator frees space in Airtable and calls resume
  active --> manual_paused: operator pause
  manual_paused --> active: operator resume
```

While paused: the processor claims no `airtable_sync` rows and makes no request, so no outbox attempt is consumed and nothing can go dead-letter because of the quota. Rows already claimed when a 429 arrives are handed back with `defer`, which returns their attempt. Each paused run writes one `execution_logs` row with outcome `paused`, so the state is visible in `/api/admin/stats`.

Failure classes for Airtable: 5xx, network, timeout are retried with backoff (these consume attempts); 401, 403, 404, 422 mean misconfiguration and go to dead-letter with a logged error for the operator to fix and replay.

## 5. Data model (summary)

`leads` 1-n `lead_answers`, 1-n `consents`, 1-1 `attribution`, 1-n `outbox`, `outbox` 1-n `execution_logs`. `destination_state` holds one quota and pause row per destination. `funnel_events` is standalone (session-scoped, no lead link, no answer values). Full DDL: `database/schema.sql`; repository interfaces: `backend/src/db/types.ts`.

Key choices
- Outbox rows hold no PII and no answers. Payloads are rendered at delivery time from the lead through per-destination builders, so erasure/retention never has to chase copies and the Meta builder physically cannot see answers (it receives a narrowed type).
- Sensitive answers (9 to 19 rows per lead plus the start answer) live only in `lead_answers`, so they can be purged independently of contact data and no integration view includes them.
- `leads.attorney_represented` flags leads whose visitor already has an attorney. Such leads are kept (D-025).
- `dedupe_key = HMAC-SHA256(DEDUPE_PEPPER, funnel_id | email_norm | phone_e164)`, unique per funnel.

## 6. Runtime configuration

| Name | Kind | Purpose |
|------|------|---------|
| `DB` | D1 binding | Database |
| `ASSETS` | assets binding | SPA |
| `ADMIN_TOKEN` | secret | Admin API auth |
| `DEDUPE_PEPPER` | secret | HMAC key for dedupe and IP hash |
| `META_PIXEL_ID` | var | Pixel id; used only when `META_ENABLED=true` |
| `META_CAPI_TOKEN` | secret | CAPI auth |
| `META_TEST_EVENT_CODE` | var (non-prod) | Test Events |
| `META_ENABLED` | var | Master switch, ships `false` (D-023) |
| `META_API_BASE` | var | CAPI base URL; pointed at the local mock in tests |
| `AIRTABLE_ENABLED`, `AIRTABLE_BASE_ID`, `AIRTABLE_TABLE`, `AIRTABLE_API_BASE` | var | Airtable mirror target; base URL pointed at the local mock in tests |
| `AIRTABLE_TOKEN` | secret | Airtable personal access token |
| `AIRTABLE_MONTHLY_CALL_BUDGET`, `AIRTABLE_MAX_RECORDS` | var | Quota headroom (defaults 900, 950) |
| `LEAD_WEBHOOK_URL`, `LEAD_WEBHOOK_SECRET` | var, secret | Optional lead delivery |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | var, secret | Bot check (optional) |
| `RETENTION_DAYS`, `LOG_RETENTION_DAYS` | var | Retention windows |
| `OUTBOX_BATCH_SIZE`, `OUTBOX_MAX_ATTEMPTS` | var | Processor tuning |

Environments: `local` (wrangler dev, local D1) and `production`. A separate `staging` Worker + D1 is optional if free limits allow: TO VERIFY (see docs/COST_VERIFICATION.md).

## 7. Observability

- `execution_logs` is the durable audit trail (deliveries, cron runs, admin actions). No PII in log messages.
- `console.log` structured JSON with `request_id` for live tailing (`wrangler tail`). Log retention on free plan: TO VERIFY.
- `GET /api/admin/stats` exposes outbox depth by status, oldest pending age, dead count, leads per day.
