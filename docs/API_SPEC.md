# API_SPEC

Base path `/api`, same origin as the SPA. JSON only (`Content-Type: application/json`), UTF-8. Version: v1 (unversioned path; breaking changes add `/api/v2`).
Schemas are implemented once in `shared/` (`@funnel/shared`, zod 4) and used by client and server. `shared/src/schemas/lead.ts`, `events.ts` and `shared/src/api.ts` are the normative form of sections 1 and 2; this document explains them.
Updated 2026-11-14 for the user decisions: real 22-question payload, no postal code, `start` block, Airtable destination, `/api/config`, destination pause endpoints. Status 2026-11-15: every endpoint below is implemented and deployed at https://shashwat-funnel.funnel-backend.workers.dev (`docs/DEPLOYMENT.md`). The Airtable destination is verified live; the Meta destination is implemented, tested against a local mock only and not verified live (pending token). The headline variant is selected in the browser with `?p=<id>` and posted as `variant`.

## 1. Conventions

- Every response carries `X-Request-Id`. Errors use one envelope:

```json
{ "ok": false, "error": { "code": "VALIDATION_FAILED", "message": "Human readable", "fields": { "contact.email": "invalid" } }, "request_id": "..." }
```

- Timestamps in API payloads are ISO-8601 UTC strings; the DB stores epoch ms.
- Max body size 16 KB on public endpoints (413 above).
- Unknown top-level or nested keys are rejected (strict schemas).
- Public endpoints: no cookies, no CORS headers (same origin only).

### Error codes

| HTTP | code | Meaning | Client action |
|------|------|---------|---------------|
| 400 | `INVALID_JSON` | Body not parseable | Fix request |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | Header missing or not a UUID | Fix request |
| 401 | `UNAUTHORIZED` | Missing/invalid admin token or webhook signature | - |
| 403 | `BOT_CHECK_FAILED` | Honeypot filled, or Turnstile explicitly rejected the token | Re-render challenge |
| 404 | `NOT_FOUND` | Unknown route or resource | - |
| 409 | `IDEMPOTENCY_CONFLICT` | Same key, different body | Generate a new key only if the user changed data |
| 409 | `INVALID_STATE` | e.g. replay of a row that is `processing` or `delivered` (without `force`) | - |
| 413 | `PAYLOAD_TOO_LARGE` | Body over limit | - |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Not JSON | - |
| 422 | `VALIDATION_FAILED` | Schema/field errors (`fields` populated) | Show field errors |
| 422 | `CONSENT_REQUIRED` | Required consent missing or not granted | Show consent error |
| 429 | `RATE_LIMITED` | Too many requests (`Retry-After` set) | Back off |
| 500 | `INTERNAL` | Unexpected error | Retry with same key |
| 502 | `UPSTREAM_FAILED` | Admin only: a required call to a destination failed (erasure could not delete the Airtable record) | Retry later |
| 503 | `STORAGE_UNAVAILABLE` | D1 write failed; nothing persisted, nothing sent | Retry with same key |

## 2. Public endpoints

### GET /api/health
200 `{ "ok": true, "version": "<git sha>", "time": "<iso>" }`. Performs a trivial D1 read; 503 `STORAGE_UNAVAILABLE` if it fails.

### POST /api/leads
Creates a lead. Headers: `Idempotency-Key: <uuid v4>` (required; generated once per funnel session by the client).

Request
```json
{
  "funnel_id": "ssd-qualification",
  "funnel_version": "1.0.0",
  "variant": "default",
  "start": { "answer": "yes", "age_threshold": 40 },
  "answers": [
    { "question_id": "receiving_ben", "value": "none" },
    { "question_id": "page_sm72h5", "value": "gt_20_hours" },
    { "question_id": "fiveyearwork", "value": "gt_6_years" },
    { "question_id": "outofwork", "value": "no" },
    { "question_id": "visit", "value": "yes" },
    { "question_id": "page_igxwft", "value": "yes" },
    { "question_id": "attorney", "value": "yes" },
    { "question_id": "attorneyfirm", "value": "other_none" },
    { "question_id": "page_9rrpa3", "value": "no" },
    { "question_id": "page_1kwm6b", "value": "female" },
    { "question_id": "page_uhs14w", "value": "55_63" },
    { "question_id": "page_8w2qbu", "value": "married" }
  ],
  "contact": {
    "email": "ada@example.com",
    "first_name": "Ada",
    "last_name": "Example",
    "phone": "(555) 010-0100"
  },
  "consents": [
    { "type": "contact_tcpa", "granted": true, "text_version": "2026-11-14" }
  ],
  "attribution": {
    "utm_source": "facebook", "utm_medium": "paid", "utm_campaign": "c1", "utm_content": null, "utm_term": null,
    "fbclid": null, "gclid": null, "fbp": "fb.1.1700000000000.123", "fbc": null,
    "landing_url": "https://example.workers.dev/", "referrer": "https://l.facebook.com/"
  },
  "client": { "started_at": "2026-11-14T10:00:00.000Z", "submitted_at": "2026-11-14T10:01:10.000Z", "page_url": "https://example.workers.dev/contact" },
  "turnstile_token": "optional-when-enabled",
  "hp": ""
}
```

Field rules
- `answers` is the ordered list of answered questions. It must be exactly one complete walk of the flow (`validateAnswerPath`): starts at `receiving_ben`, every value is an option of its question, every next question is the one the routing rules give, and it ends at the email step. 9 to 19 entries. Anything else is 422 with `fields["answers.<index>"]`.
- `start.answer` is `yes` or `no`; `start.age_threshold` is the age shown in the start question (18-99).
- `variant` is `default` or a headline variant key (`p12`, `p22` ... `p32`).
- `contact`: email trimmed and lowercased; phone must be 10 digits or 11 starting with 1, stored as E.164 (`+1...`); names trimmed, 1 to 80 characters. `25550100100` is rejected. No postal code.
- There is no disqualifying answer. `attorney = yes` is accepted like any other path; the server sets `leads.attorney_represented = 1`.
- `consents`: every consent type marked required in the shared registry must be present with `granted: true`. The server looks up the text by `type` + `text_version`; the client never sends the text.
- `attribution` values max 512 chars each; all optional.
- `hp` is a honeypot and must be empty.

Processing order (normative)
1. Parse, size/content-type checks, strict validation.
2. Honeypot, minimum fill time (`submitted_at - started_at`), rate limit, Turnstile (verifier error/timeout -> continue with `spam_check=unverified`; explicit rejection -> 403).
3. Required-consent check (`checkRequiredConsents`; failure is 422 `CONSENT_REQUIRED`). Normalize; compute `request_hash` (SHA-256 of canonical JSON of the validated body, excluding `turnstile_token` and `client.submitted_at`), `dedupe_key`, and the attorney flag (`deriveLeadFlags`). `qualification_status` is always `unknown`.
4. One D1 batch: insert `leads`, `lead_answers` (one row per answer plus `start_age_gate`), `consents`, `attribution`, and one `outbox` row per configured destination (`airtable_sync`, `meta_capi`, `webhook`).
5. On success respond, then `ctx.waitUntil(processOutbox(env, { trigger: "inline", leadId }))`. The inline run handles `meta_capi` and `webhook` only; `airtable_sync` rows wait for the cron batch. No integration call occurs before step 4 commits.
6. On unique violation: if `idempotency_key` exists -> compare `request_hash` (equal: replay response; different: 409). Else the dedupe key exists -> increment `duplicate_count`, set `last_duplicate_at`, create no outbox rows, respond as accepted.

Response 200 (identical for new, idempotent replay and duplicate, per D-008)
```json
{ "ok": true, "result": "accepted", "event_id": "lead-<idempotency key>", "request_id": "..." }
```
`event_id` is derivable by the client; it is echoed for convenience and used as the Pixel `eventID`. The lead's internal id and flags are not returned. The client shows the result screen only after this 200 (the reference navigated without waiting).

Errors: 400, 403, 409 `IDEMPOTENCY_CONFLICT`, 413, 415, 422, 429, 503.

### POST /api/events

Rate limited per `CF-Connecting-IP` (`EVENTS_RATE_LIMIT_MAX`, default 120 per `EVENTS_RATE_LIMIT_WINDOW_SEC`, default 60): 429 `RATE_LIMITED` with `Retry-After`. Best effort, in memory per isolate.

First-party funnel analytics. Sent with `navigator.sendBeacon`/`fetch keepalive`. Best effort: failures are ignored by the client.

```json
{ "session_id": "<uuid>", "funnel_id": "ssd-qualification", "funnel_version": "1.0.0", "variant": "default",
  "events": [ { "name": "step_view", "step_key": "receiving_ben", "step_index": 1, "at": "2026-11-14T10:00:01.000Z" } ] }
```
- `name` in `funnel_view | step_view | step_complete | email_view | contact_view | submit_attempt | submit_success | submit_error | result_view`.
- `step_key` is `start`, a question id, `email`, `contact` or `result`.
- No answer values, no contact data; schema is strict. Max 20 events per call.
- Response 202 `{ "ok": true }`. Can be disabled by config (then always 202, nothing stored).

### GET /api/config
Public runtime flags for the SPA. No secrets.
```json
{ "ok": true, "meta": { "enabled": false, "pixel_id": null }, "turnstile_site_key": null }
```
`meta.enabled` is true only when `META_ENABLED=true` and a Pixel id is set. It ships false.

## 3. Admin endpoints

Auth: `Authorization: Bearer <ADMIN_TOKEN>`. 401 otherwise. All calls write an `execution_logs` row (`kind='admin'`, action name, no PII). Responses `Cache-Control: no-store`.

| Method and path | Purpose | Notes |
|-----------------|---------|-------|
| GET `/api/admin/leads` | List leads | Query: `from`, `to` (ISO), `funnel_id`, `variant`, `attorney_represented=0|1`, `limit` (<=200), `cursor`. Returns `{ items, next_cursor }`. Contact fields included; answers excluded. |
| GET `/api/admin/leads/:id` | Lead detail | Includes answers, consents, attribution, outbox rows, last logs. |
| DELETE `/api/admin/leads/:id` | Erasure | If an `airtable_sync` row holds an Airtable record id (any status), deletes that record first (one API call, counted against the monthly budget; a 2xx decrements `records_synced`, never below 0). Airtable 404 means the record is already gone and counts as success. Any other failure (other non-2xx, network, timeout) returns 502 `UPSTREAM_FAILED` and deletes nothing. 409 `INVALID_STATE` while the sync row is `processing` (retry in a few minutes). Then hard-deletes lead and children (cascade). 200 `{ ok, deleted: true, airtable }`, `airtable` = `deleted`, `already_deleted` (Airtable answered 404), `not_synced`, `record_id_unknown` (mirrored but Airtable returned no record id) or `unknown` (no sync row left and the lead is older than `LOG_RETENTION_DAYS`: it may have been mirrored before sync rows were kept). The last two add `airtable_note`: delete the Airtable record with that `lead_id` by hand. 404 after the first success. |
| GET `/api/admin/leads/export` | Export | Reads D1 only; works with Airtable off or paused. Query: `format=csv|json` (default csv), `from`, `to`, `include_answers=0|1`, `include_consents=0|1`, `include_attribution=0|1` (any other value is 422). With attribution: `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `fbclid`, `gclid`, `landing_url`, `referrer` appended after the other columns (empty/null when the lead has no attribution row; script flag `--include-attribution`). With answers: one column per reference field name (`PPR_receiving_ben`, ...) holding the option label, plus `start_age_gate`. `attorney_represented` is always included. CSV cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'`. |
| GET `/api/admin/outbox` | List outbox | Query: `status`, `destination`, `lead_id`, `limit`, `cursor`. |
| POST `/api/admin/outbox/:id/replay` | Replay one | Allowed from `dead`, `cancelled`, `pending`; body `{ "force": false }` (`force` also allows `delivered`). Sets `status=pending`, `attempts=0`, `next_attempt_at=now`. 409 `INVALID_STATE` otherwise. |
| POST `/api/admin/outbox/replay` | Bulk replay | Body `{ "status": "dead", "destination": "meta_capi", "from": "...", "to": "...", "limit": 100 }`. Returns `{ replayed: n }`. |
| POST `/api/admin/outbox/process` | Run processor now | Body `{ "limit": 20 }`. Returns `{ claimed, delivered, retried, dead }`. |
| POST `/api/admin/retention/run` | Run retention | Body `{ "dry_run": true }`. Returns counts per table: `logs`, `events`, `outbox` (delivered rows older than `LOG_RETENTION_DAYS`; `airtable_sync` rows are kept for the life of the lead because erasure needs their record id), `leads`. A missing flag is a dry run. With the Airtable mirror configured and `dry_run:false`, each expired lead's mirrored record is deleted before the lead is anonymized and the result adds `airtable: { deleted, deferred }` (`deferred` = expired leads left un-anonymized for the next run because their record could not be deleted yet). |
| GET `/api/admin/destinations` | Quota and pause state | One entry per destination: period, calls used, records synced, `paused_until`, `pause_reason`. |
| POST `/api/admin/destinations/:destination/pause` | Manual pause | `airtable_sync` only: `meta_capi` and `webhook` give 422 (switch them with `META_ENABLED` / `LEAD_WEBHOOK_URL`). Body `{ "until": "<iso>" | null }`. |
| POST `/api/admin/destinations/:destination/resume` | Clear a pause | `airtable_sync` only (422 otherwise). Used after freeing space in a full Airtable base. Optional body `{ "records_synced": <non-negative integer> }` sets the Worker's record count (422 otherwise). Does not reset the monthly call counter. |
| GET `/api/admin/health` | Operator summary | Outbox by status, pending, dead, oldest pending age; destinations paused flags (a timed pause that has elapsed reports `paused: false`); Airtable calls vs budget and records vs cap; last cron and retention run; `alerts_configured`. No PII. |
| GET `/api/admin/stats` | Health/metrics | Leads per day, flagged (attorney) count, outbox counts by status and destination, oldest pending age, dead count, Airtable calls used this month and records synced, pause state, funnel step counts by variant. |

## 4. Idempotency and dedupe summary

| Case | Detection | DB effect | Outbox | HTTP |
|------|-----------|-----------|--------|------|
| New lead | no conflict | bundle inserted | rows created | 200 accepted |
| Client retry (same key, same body) | `ux_leads_idempotency` + equal `request_hash` | none | none | 200 accepted |
| Same key, different body | `ux_leads_idempotency` + different hash | none | none | 409 |
| Same contact, new key | `ux_leads_dedupe` | `duplicate_count + 1` | none | 200 accepted |

Outbox idempotency: `outbox.dedupe_key = destination:event_type:lead_id` (unique). Receivers dedupe on event id.

## 5. Outbound webhook (destination `webhook`)

Sent when `LEAD_WEBHOOK_URL` is configured. HTTPS only. Timeout 10 s.

Headers
- `Content-Type: application/json`
- `X-Event-Id: lead-<idempotency key>` (stable across retries; receivers must dedupe on it)
- `X-Event-Type: lead.created`
- `X-Attempt: <n>`
- `X-Timestamp: <unix seconds>`
- `X-Signature: v1=<hex HMAC-SHA256(LEAD_WEBHOOK_SECRET, X-Timestamp + "." + raw body)>`

Body (rendered at send time from current DB state)
```json
{
  "event_id": "lead-…", "event_type": "lead.created", "created_at": "2026-11-14T10:01:10.000Z",
  "lead": { "id": "…", "funnel_id": "ssd-qualification", "funnel_version": "1.0.0", "variant": "default",
            "attorney_represented": true,
            "contact": { "first_name": "…", "last_name": "…", "email": "…", "phone_e164": "…" },
            "consents": [ { "type": "contact_tcpa", "granted": true, "text_version": "2026-11-01", "granted_at": "…" } ],
            "attribution": { "utm_source": "…", "utm_medium": "…", "utm_campaign": "…" } }
}
```
The webhook body never contains answers (D-026). A receiver that needs them uses the admin export.

Receiver contract
- Verify signature and reject timestamps older than 5 minutes.
- 2xx = delivered. 408/429/5xx/network/timeout = retry with backoff. Any other 4xx = dead-letter immediately.
- Response body ignored (first 500 chars stored, scrubbed, for diagnostics).

Retry schedule (defaults; see ARCHITECTURE section 4): 30 s, 1 m, 2 m, 4 m, 8 m, 16 m, 32 m, 64 m, 128 m between attempts 1..10, +/-20% jitter, then `dead`. Actual timing is quantized by the cron interval (TO VERIFY, see docs/COST_VERIFICATION.md).

## 6. Airtable mirror (destination `airtable_sync`)

Behavior and quota rules: ARCHITECTURE section 4a. Verified against a local mock only.

Request (one per cron run, up to 10 records):
```
PATCH {AIRTABLE_API_BASE}/v0/{AIRTABLE_BASE_ID}/{AIRTABLE_TABLE}
Authorization: Bearer {AIRTABLE_TOKEN}
Content-Type: application/json

{ "performUpsert": { "fieldsToMergeOn": ["lead_id"] },
  "records": [ { "fields": { "lead_id": "…", "created_at": "2026-11-14T10:01:10.000Z", "first_name": "…", "last_name": "…",
                             "email": "…", "phone": "+15550100100", "attorney_flag": true, "variant": "default",
                             "utm_source": "…", "utm_medium": "…", "utm_campaign": "…", "utm_content": null, "utm_term": null,
                             "consent_version": "2026-11-14", "consent_at": "2026-11-14T10:01:10.000Z" } } ] }
```
Field set is exactly `AIRTABLE_FIELDS`. No answers.

| Response | Effect on the batch | Effect on the destination |
|---|---|---|
| 2xx | all rows `delivered`, record id stored in `external_ref` | `records_synced` increased by the number of created records |
| 429 (rate limit) | all rows deferred, attempts unchanged | paused 60 s; third in a row pauses until the next UTC month |
| 429 naming the monthly limit | all rows deferred, attempts unchanged | paused until the next UTC month |
| 5xx, network error, timeout 10 s | all rows retried with backoff | none |
| 401, 403, 404, 422 | all rows `dead` | error logged; operator fixes config and replays |
| not sent: budget used or record cap reached | nothing claimed | paused (`monthly_quota` or `record_cap`) |

## 7. Inbound webhooks

None in v1. Reserved: `POST /api/webhooks/lead-status` (receiver posts back disposition), to be specified only if a lead destination requires it (ASSUMPTION A-04). It would use the same signature scheme and an `Idempotency-Key`.
