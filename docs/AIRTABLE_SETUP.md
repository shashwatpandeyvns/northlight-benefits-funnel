# AIRTABLE_SETUP

Status 2026-11-15: written on 2026-11-14 from the code contract and `docs/COST_VERIFICATION.md`, before any Airtable account was used. Since then the sync has been verified live on the deployed Worker (`docs/DEPLOYMENT.md`). Items still marked UNVERIFIED (429 and monthly-limit handling, delete semantics) were not part of that live check.

Airtable is a downstream mirror. D1 is the source of truth and the admin export reads D1 only. The mirror can be off, paused or broken without losing a lead.

## 1. Create the base (manual, not done)

1. Create a base and a table named `Leads` (or set `AIRTABLE_TABLE` to your name).
2. Create exactly these fields. Names must match `AIRTABLE_FIELDS` in `shared/src/integrations/destinations.ts` character for character; the sync sends only these keys.

| Field name | Suggested Airtable type | Notes |
|---|---|---|
| `lead_id` | Single line text | Upsert merge key (`fieldsToMergeOn: ['lead_id']`). Make it the primary field if you like |
| `created_at` | Single line text, or Date with time (ISO, UTC) | Sent as an ISO-8601 string |
| `first_name` | Single line text | |
| `last_name` | Single line text | |
| `email` | Email | Lowercased by the server |
| `phone` | Single line text | E.164, for example `+15550100100`. A Phone type may reject some values: UNVERIFIED |
| `attorney_flag` | Checkbox | The only answer-derived field mirrored (flag for review). Not a disqualifier |
| `variant` | Single line text | Headline variant, `default` or `p12` etc |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` | Single line text | May be empty |
| `consent_version` | Single line text | Consent text version |
| `consent_at` | Single line text, or Date with time | ISO-8601 |

Qualification answers are never sent to Airtable. Do not add answer columns.

## 2. Token

Create a personal access token limited to this one base with scope `data.records:write` (create/update/delete records). `data.records:read` is not required by the code. Scope names and whether an upsert needs more: UNVERIFIED. Store it as a Worker secret (`wrangler secret put AIRTABLE_TOKEN`: not run) or in `backend/.dev.vars` for local work. Never commit it.

## 3. Configuration

Variables (see `backend/wrangler.toml` and `.env.example`): `AIRTABLE_ENABLED=true`, `AIRTABLE_BASE_ID`, `AIRTABLE_TABLE`, secret `AIRTABLE_TOKEN`, optional `AIRTABLE_MONTHLY_CALL_BUDGET` (default 900) and `AIRTABLE_MAX_RECORDS` (default 950). `AIRTABLE_API_BASE` stays `https://api.airtable.com`, or points at the local mock from `tests/mocks` for local runs.

## 4. What happens at the limits

Limits recorded on 2026-11-14 in `docs/COST_VERIFICATION.md` (Free plan): 1,000 API calls per workspace per month, 1,000 records per base, 10 records per request, 5 requests per second per base.

| Situation | Behavior |
|---|---|
| Normal | Cron only, one request per run, up to 10 leads, upsert on `lead_id`. 1,000 leads cost about 100 calls |
| Rate-limit 429 | Rows are handed back without using an attempt; destination paused 60 s; third 429 in a row pauses until the next UTC month |
| 429 naming the monthly limit | Paused until the first moment of the next UTC month. The body detection is one small function in the integration module and is UNVERIFIED against live Airtable |
| Calls used reaches the budget | Nothing claimed, no request, pause `monthly_quota` until next month |
| Records synced reaches the cap | Pause `record_cap` with no end time. Free space (delete or archive records in Airtable), then `POST /api/admin/destinations/airtable_sync/resume`. Resume does not reset the monthly call counter |
| 5xx, network, 10 s timeout | Retried with backoff (consumes attempts) |
| 401, 403, 404, 422 | Rows go to `dead` with an error log: fix the token, base id, table name or field names, then replay (`docs/RUNBOOK.md`) |

While paused nothing is lost: leads stay `pending` in the outbox and export keeps working from D1.

## 5. Erasure

`DELETE /api/admin/leads/:id` first deletes the mirrored Airtable record (one `DELETE` call, counted in the monthly budget) and only then deletes the D1 rows. If the Airtable call fails for any reason, including 404, the endpoint returns 502 `UPSTREAM_FAILED` and deletes nothing. A 404 is treated as a failure because a wrong base or table looks the same as an already deleted record. If you removed the record by hand in Airtable and erasure is stuck, that is a known gap (see RUNBOOK).

## 6. Not verified

Upsert semantics, the 429 body for the monthly limit, delete-record behavior, token scopes and field type acceptance were not checked against a live base. The code was tested only against mocks.
