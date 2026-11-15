# RUNBOOK

Status 2026-11-15: deployed at https://shashwat-funnel.funnel-backend.workers.dev (`docs/DEPLOYMENT.md`); the commands below were written for and run against a local Worker. Every command is marked "run locally on 2026-11-14" (it was executed on the local Windows machine) or "not run". Commands marked "not run" are untested instructions. All `curl` examples use a local base URL and placeholder token.

Convention: `BASE=http://127.0.0.1:8787`, `TOKEN=<value of ADMIN_TOKEN from backend/.dev.vars>`. Never paste a real token into a ticket or chat.

## 1. Local setup

| Command | Purpose | Status |
|---|---|---|
| `npm install` | Install dependencies | not run by WP-E (already installed) |
| `npm run typecheck` | Type check all workspaces | run locally on 2026-11-14 (see hand-off for result: other packages' files in flight caused errors outside WP-E paths) |
| `npm run lint` | ESLint | run locally on 2026-11-14, exit 0 |
| `npm test` | Unit tests | run locally on 2026-11-14, see hand-off for counts |
| `npx vitest run --root backend test/admin` | Admin API tests only | run locally on 2026-11-14, 30 passed |
| `npm run build` | Build the SPA | not run by WP-E |
| `npm run db:migrate:local -w backend` | Apply migrations to the local D1 | not run by WP-E |
| `npm run dev:api` | `wrangler dev` on 127.0.0.1:8787 | not run by WP-E |

Put `ADMIN_TOKEN` and `DEDUPE_PEPPER` in `backend/.dev.vars` (generate with `openssl rand -hex 32`: not run). Without `ADMIN_TOKEN` every admin call returns 401.

## 2. Admin API quick reference

All admin calls need `Authorization: Bearer $TOKEN`, return `Cache-Control: no-store`, and write one `execution_logs` row (`kind='admin'`, action name, status, no PII, no ids from the URL). Full list: `docs/API_SPEC.md` section 3.

| Task | Command | Status |
|---|---|---|
| Stats | `curl -H "Authorization: Bearer $TOKEN" $BASE/api/admin/stats` | not run |
| Stats via script | `ADMIN_BASE_URL=$BASE ADMIN_TOKEN=$TOKEN node scripts/admin/stats.mjs` | not run (only the missing-env exit path, exit 2, was run locally on 2026-11-14) |
| List leads | `curl -H "Authorization: Bearer $TOKEN" "$BASE/api/admin/leads?limit=50"` | not run |
| Lead detail | `curl -H "Authorization: Bearer $TOKEN" $BASE/api/admin/leads/<id>` | not run |
| Export CSV, no answers | `node scripts/admin/export.mjs --out leads.csv` | not run |
| Export with answers and consents | `node scripts/admin/export.mjs --include-answers --include-consents --out leads-full.csv` | not run |
| Export with attribution (UTM, click ids, landing URL, referrer) | `node scripts/admin/export.mjs --include-attribution --out leads-attribution.csv` | not run |
| Export JSON for a date range | `node scripts/admin/export.mjs --format json --from 2026-11-01T00:00:00Z --to 2026-12-01T00:00:00Z` | not run |

Export files contain personal data and, with `--include-answers`, sensitive answers. Store them encrypted, share minimally, delete when done. CSV cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'` (so phone numbers in `+1...` form appear as `'+1...`; strip the apostrophe on import if needed). Export reads D1 only and works with Airtable off or paused. It stops at 10,000 rows and sets `X-Export-Truncated: true`; narrow the date range.

## 3. Failed or stuck deliveries

1. Look at counts: stats `outbox.by_destination_status`, `outbox.dead_count`, `outbox.oldest_pending_age_ms`.
2. List dead rows: `curl -H "Authorization: Bearer $TOKEN" "$BASE/api/admin/outbox?status=dead"` (not run). Read `last_error` and `last_status_code`.
3. Fix the cause (token, config, destination outage).
4. Replay one: `node scripts/admin/replay.mjs --id <outbox id>`; replay many: `node scripts/admin/replay.mjs --bulk --status dead --destination meta_capi --limit 100`; add `--process` to run the processor once (all not run).
5. Replay rules: allowed from `dead`, `cancelled`, `pending`. A `processing` row or a `delivered` row returns 409 `INVALID_STATE`; `--force` (single replay only) also allows `delivered`. Replay resets attempts and `next_attempt_at`. A delivered Airtable row replayed with `--force` is an upsert on `lead_id`, so it updates, not duplicates (UNVERIFIED against live Airtable).
6. Manual processor run: `POST /api/admin/outbox/process` with `{"limit":20}` (not run).

A row stays `processing` only while its lease lasts; after a crash the next run reclaims it.

## 4. Airtable paused

1. `curl -H "Authorization: Bearer $TOKEN" $BASE/api/admin/destinations` (not run) shows `calls_used`, `records_synced`, `paused_until`, `pause_reason`.
2. `monthly_quota` or `rate_limit`: wait; it clears on rollover or expiry. Nothing is lost, leads stay pending.
3. `record_cap`: the pause has no end time. Delete or archive records in Airtable, count what the base now holds, then resume AND tell the Worker that count, otherwise it still believes the base is full and pauses again on the next run: `curl -X POST -H "Authorization: Bearer $TOKEN" -d '{"records_synced":<n>}' $BASE/api/admin/destinations/airtable_sync/resume`. `records_synced` must be a non-negative integer (else 422). Resume does not reset the call counter. Covered by `tests/integration/airtable-resilience.test.ts`.
4. Manual pause (maintenance): `curl -X POST -H "Authorization: Bearer $TOKEN" -d '{"until":null}' $BASE/api/admin/destinations/airtable_sync/pause` (not run). `until: null` pauses until resumed.

## 5. Erasure request

1. Find the lead id from the list or detail endpoint.
2. `curl -X DELETE -H "Authorization: Bearer $TOKEN" $BASE/api/admin/leads/<id>` (not run).
3. 200 `{ok:true,deleted:true,airtable:...}`: all D1 rows are gone; a second call returns 404. `airtable: "deleted"` means the mirrored record was deleted (and `records_synced` was decremented), `"already_deleted"` that Airtable answered 404 (record already gone, e.g. removed by hand; treated as success), `"not_synced"` that the lead never reached Airtable. `"record_id_unknown"` or `"unknown"` (with `airtable_note`) mean the Worker cannot tell which Airtable record to delete (no record id stored, or the lead predates keeping `airtable_sync` rows past `LOG_RETENTION_DAYS`): find the record with that `lead_id` in Airtable and delete it by hand.
   409 `INVALID_STATE`: an Airtable sync for this lead is running right now. Wait a few minutes and retry.
4. 502 `UPSTREAM_FAILED` (an Airtable failure other than 404: 5xx, 401/403/422, 429, network, timeout): nothing was deleted. The Airtable record is deleted FIRST and D1 only afterwards (covered by `tests/integration/erasure.test.ts`). Check Airtable config and quota (`/destinations`), then retry. A 404 no longer blocks erasure: it is reported as `airtable: "already_deleted"`. Caveat (UNVERIFIED against live Airtable): a wrong `AIRTABLE_BASE_ID` or `AIRTABLE_TABLE` also answers 404, so if erasures unexpectedly report `already_deleted`, check the base and table names and look for the `lead_id` in Airtable.
5. Backups and exports you already made are not touched. Delete them separately.

## 6. Retention

`POST /api/admin/retention/run` with `{"dry_run":true}` returns counts per table without changing anything. A missing `dry_run` flag is treated as a dry run. `{"dry_run":false}` applies it. The daily cron (03:17 UTC) calls the same function with `dry_run:false`. Execution logs, funnel events and DELIVERED outbox rows older than `LOG_RETENTION_DAYS` (default 30) are pruned (the result has `logs`, `events`, `outbox` counts); dead, pending and cancelled outbox rows are never pruned, so a failing delivery is not lost to housekeeping; leads past `purge_after` (from `RETENTION_DAYS`, default 90) are anonymized (contact fields nulled; answers, consents and attribution deleted). Periods are placeholders pending legal sign-off.

**Airtable mirror during retention** (only when `AIRTABLE_ENABLED=true` and base, table and token are set; otherwise retention behaves exactly as before and makes no Airtable call):
- Before a lead is anonymized, its mirrored Airtable record (record id from the lead's `airtable_sync` outbox row, `external_ref`) is deleted with the same helper erasure uses. A 404 counts as already deleted. A 2xx decrements `records_synced` (never below 0). After anonymizing, the lead's `airtable_sync` outbox rows are removed, so a pending sync can never push an anonymized record.
- Leads that were never mirrored (pending, dead or cancelled sync row without a record id, or no sync row) are anonymized without any call. A delivered sync row without a record id is anonymized too and logged with `error_code=airtable_record_id_unknown`: delete the Airtable record with that `lead_id` by hand.
- If the delete fails (5xx, 401/403/422, network, timeout) the lead is left un-anonymized and retried on the next run; one `execution_logs` row (`kind=retention`, `action=retention_airtable_delete`, `outcome=error`, `error_code=airtable_delete_failed`, `http_status`, the lead id, no PII) is written and the run continues with the other leads. A lead whose sync is `processing` is skipped with `airtable_sync_in_progress`.
- Budget: every delete is one Airtable API call, counted in `destination_state.calls_used` before it is made. Deletes stop for the run (remaining leads wait, still un-anonymized) when `calls_used` reaches `AIRTABLE_MONTHLY_CALL_BUDGET` (`error_code=airtable_budget`), the destination is paused for `rate_limit`, `monthly_quota` or `manual` (`airtable_paused`; a `record_cap` pause does not stop deletes, they free space), Airtable answers 429 (`airtable_rate_limited`), or 10 deletes were made this run (`airtable_run_limit`; the daily cron shares a 50-subrequest invocation with the outbox processor). The result and the summary log row carry `airtable.deleted` and `airtable.deferred`.
- If expired leads keep showing up as `deferred`, check `/api/admin/destinations` and the `retention_airtable_delete` log rows. A dry run never calls Airtable.

## 7. Operator visibility

**Health summary (one screen).** `ADMIN_BASE_URL=$BASE ADMIN_TOKEN=$TOKEN node scripts/admin/health.mjs` (add `--json` for raw output) prints pending and dead outbox counts, oldest pending age, paused destinations with reason, Airtable calls against the monthly budget and records against the cap, the last cron run, the last retention run and whether alerts are configured. Exit code 3 means something needs attention (dead rows, a paused destination, or no cron run recorded). The same data is at `GET /api/admin/health` (counts and timestamps only, no PII).

**Dead or failing rows.** `node scripts/admin/outbox.mjs` lists dead rows (`--status pending --destination airtable_sync --limit 50` to filter). Replay with section 3 (`scripts/admin/replay.mjs` or `POST /api/admin/outbox/replay`). Tested end to end in `tests/integration/webhook-cron-alert.test.ts`.

**Failure alert (optional, off by default).** Set the secret `SLACK_WEBHOOK_URL` (a Slack-compatible incoming webhook; https only, or http to localhost for testing): `cd backend && npx wrangler secret put SLACK_WEBHOOK_URL`. After each outbox run that moved rows to `dead` or newly paused a destination, ONE message is POSTed as `{"text": ...}` with one line per destination: counts, destination name and error code only. It never contains names, emails, phone numbers, lead ids or response bodies. A failing or slow Slack endpoint (3 s timeout) never affects delivery. Unset the secret to turn it off. Tested against a local receiver only; no real Slack call was made.

**Turnstile.** With `TURNSTILE_SECRET` set, a missing token or a token Cloudflare rejects returns 403 `BOT_CHECK_FAILED`. If the verifier itself cannot be reached (timeout, 5xx), the default is fail OPEN: the lead is accepted, because losing a real lead costs more than letting a bot through, and the IP rate limit and honeypot still apply. Set `TURNSTILE_FAIL_CLOSED=true` to fail closed (403 `BOT_CHECK_FAILED`) instead. With no secret, Turnstile is off.

**Rate limits.** `POST /api/leads`: `RATE_LIMIT_MAX` stored leads per IP hash per `RATE_LIMIT_WINDOW_SEC`. `POST /api/events`: `EVENTS_RATE_LIMIT_MAX` (default 120) per `EVENTS_RATE_LIMIT_WINDOW_SEC` (default 60) per `CF-Connecting-IP`, returns 429 `RATE_LIMITED` with `Retry-After`. The events limit is in memory per Worker isolate (best effort, resets on restart); it blunts floods, it is not a hard quota.

**Integration tests (local only).** `npm run test:integration -w tests` starts a real `wrangler dev --local --test-scheduled` Worker on a fresh temp D1 plus local mocks. No login, no remote D1, no deploy. Not part of CI.

## 8. Not covered yet

Deployment changes, `wrangler secret put` for the new alert secret, remote D1, live Airtable, live Meta, a real Slack workspace. None of these were done or tested.
