# WP-D part 2: real run results

Run 2026-11-14 on Windows 11, Node 24.19, Playwright 1.65 with Chromium (installed with `npx playwright install chromium`),
wrangler 4.162 in local mode. Everything local: mocks on 127.0.0.1, local D1 in `tests/.e2e-state*`, no login, no remote, no deploy.
All numbers below come from the logs of the runs.

## Commands and totals

| Command | Result |
|---|---|
| `npm run e2e` (final run) | 265 passed, 0 failed, 0 skipped (2.9 min) |
| `npx playwright test -c playwright.failure.config.ts` (from tests/) | 6 passed, 1 failed (F7 = defect D-2), 0 skipped |
| `npm test -w tests` (mock unit tests) | 25 passed in 3 files |
| `npm run typecheck`, `npm run lint` (root) | pass |

`npm run e2e` breakdown (desktop-chromium 131, mobile-chromium Pixel 7 131, meta-enabled 3). Per browser project:
attribution 4, a11y/axe 7, happy-path 2, harness smoke 2, navigation 30 (guards for all 22 questions plus email/contact/result, back control, history, progress, reload), privacy 6, routing branches 62, submit resilience 7, validation 11. Meta-enabled pixel spec: 3.

### History of this session
- First `npm run e2e`: Worker did not start (defect D-1). Worked around inside tests/ (see Harness changes).
- Second run: 255 passed, 10 failed (5 specs x 2 projects). All 5 were wrong assumptions in the specs, not product defects, fixed in `tests/e2e`:
  1. attribution: expected age threshold 45; the shared default is 40 (`START_SCREEN.defaultAgeThreshold`). Now uses the constant.
  2. happy-path: compared the posted phone to 10 digits; the client sends E.164 (+1XXXXXXXXXX). Now compares the last 10 digits.
  3. navigation Back/Forward: raced the 260 ms auto-advance; now waits for the next question before `goBack`.
  4. navigation re-route: used option values `yes`/`no` that do not exist for `receiving_ben`; rewritten as a real re-route (q2 `not_working` -> `lastworked`, Back, q2 `gt_20_hours` -> `fiveyearwork`). Stronger than before, not weaker.
  5. privacy events: read the batch as a list of events; the schema is `{session_id, ..., events: [...]}`. Now reads `events` and asserts every event has only schema keys.
- Third run: 263 passed, 2 failed (happy-path phone; my first edit had not applied). Fixed. Final run: 265 passed.
- Failure suite: first runs failed on my own test bugs (looked for `lead_id` in the public response, which carries none by design; read `attempts` while the row was `processing`). Fixed in the spec; no assertion removed.

## Harness changes (tests/** only)
- `mocks/start-worker.ts`: adds `RATE_LIMIT_MAX=100000` and `PUBLIC_ORIGIN` (per Worker port) through `--var`; new `failure` mode; uses `mocks/wrangler.e2e.toml`.
- `mocks/wrangler.e2e.toml` and `mocks/e2e-worker-entry.mts`: test-only copy of `backend/wrangler.toml` whose entry re-exports only the default handler (needed because of D-1). Source untouched. No `.dev.vars` file was written (vars go through `--var`, so nothing outside tests/ changes).
- `playwright.failure.config.ts` and `failure/failure-injection.spec.ts`: failure-injection suite on its own ports (Worker 8791, Airtable mock 8797, Meta mock 8798, dead webhook port 8799). Do not run it at the same time as `npm run e2e` (both rebuild `frontend/dist`).
- The failure spec is not covered by `tests/tsconfig.json` (not editable by me); I type-checked it ad hoc with `tsc --ignoreConfig --strict`, no errors.
- `tests/test-results-failure` and `tests/.e2e-state-failure` are not in a .gitignore yet (root .gitignore is not mine).

## Failure-injection results
Worker has Airtable on (budget 6 calls/month), Meta on, webhook pointing at a dead port.

| Test | Result | What it shows |
|---|---|---|
| F1 Meta mock 500 once, webhook down | pass | POST /api/leads 200 in under 5 s, lead stored, Meta row retried (pending, not dead), delivered after replay, 2+ Meta requests all with one `event_id`; webhook row stays undelivered and not dead |
| F2 Meta mock hangs (10 s adapter timeout) | pass | response not delayed (under 5 s), lead stored, row pending after the timeout, delivered after recovery |
| F3 Airtable 429 rate limit | pass | inline runs make no Airtable call; first manual/cron-path run makes exactly 1 call, all rows deferred with `attempts` still 0, pause `rate_limit`; 2 more runs while paused make 0 calls; after resume plus replay one call carries all rows, `performUpsert.fieldsToMergeOn=['lead_id']`, field keys within `AIRTABLE_FIELDS` |
| F4 Airtable monthly-limit 429 | pass | pause `monthly_quota` with `paused_until` = first ms of next UTC month; 3 more runs make 0 calls; row stays pending; JSON export still returns the lead |
| F5 budget | pass | 9 more leads processed against a budget of 6: mock saw exactly 6 requests in total, `calls_used` 6, pause `monthly_quota`, no dead rows, unsynced rows still pending |
| F6 nothing lost | pass | every submitted lead is in D1, zero dead outbox rows |
| F7 admin resume makes deferred rows claimable | FAIL at the time (defect D-2, since FIXED; not re-run in Playwright) | defect D-2 |

## Defects (no source was changed)
| Id | Owner | Sev | Repro | Expected | Actual |
|---|---|---|---|---|---|
| D-1 | lead/integrator (`backend/src/index.ts`) | P0 (blocks local dev and deploy) | `npm run dev -w backend` or `wrangler dev` | Worker starts | workerd refuses to start: `Incorrect type for map entry 'RETENTION_CRON': the provided value is not of type 'function or ExportedHandler'`. The entry module has `export const RETENTION_CRON`; a Worker module may only export handlers and classes. Fix: do not export the constant (move it to another module). Tests use a wrapper entry to get around it. |
| D-2 | outbox (deferral in `processOutbox`) with admin (`resume`) | P2 | Failure suite F3/F7: 429 on a batch, `POST /api/admin/destinations/airtable_sync/resume`, `POST /api/admin/outbox/process` | Resume lets the next run claim the deferred rows | Deferral also moves each row's `next_attempt_at` to the pause end (60 s for rate limit, next month for monthly limit), so after resume `claimed` is 0 until then or until an admin replays the rows. Rows are not lost. Either document it in RUNBOOK or have resume make deferred rows due. |

Status 2026-11-15: both FIXED.
- D-1 FIXED: `backend/src/index.ts` no longer exports `RETENTION_CRON` (it is a module-local constant); the entry module exports only the default handler, so `wrangler dev` starts and the Worker deploys.
- D-2 FIXED: `resume` (`backend/src/db/d1/state.ts` and the fake) now also sets `next_attempt_at = now` on the destination's deferred `pending` rows, so the next run claims them without a replay. Covered by the repository suite test "resume makes rows deferred by a pause due again (defect D-2)" (`backend/test/db/repository.suite.ts`, run against local D1 and the fake). The Playwright failure suite (F7) was not re-run.

No other defects found in frontend, backend API or admin in the behaviours exercised.

## Manual walk (one lead through the running local app, then D1 inspection)
Worker on 8787 (Meta disabled, Airtable enabled pointing at the mock). Headless Chromium walked start, 16 answers (including conditional `lastworked` and `conditionstart`), email, contact, submit, with `?utm_source=facebook&utm_campaign=walk&fbclid=ABC123`. POST /api/leads returned 200, page went to `/result`, title stayed `Get Started`, URL had no query, the only host contacted was `127.0.0.1:8787`.
Then `POST /api/admin/outbox/process` returned `claimed 1, delivered 1`. Rows read with `wrangler d1 execute DB --local --persist-to tests/.e2e-state/primary`:
- `leads`: 1 row for the synthetic contact, phone `+12125550177`, `attorney_represented` 0, `qualification_status` `unknown`, `dedupe_key` a 64-hex hash.
- `lead_answers`: 17 rows (`start_age_gate` at index 0 plus 16 answers at indexes 1 to 16, same order as the walk).
- `attribution`: `utm_source=facebook`, `utm_campaign=walk`, `fbclid=ABC123`, `fbc=fb.1.<ts>.ABC123`, landing URL without query.
- `outbox`: one row, `airtable_sync`, delivered, attempts 1, `external_ref=recMOCK00000001`. Columns hold only ids, the dedupe key (`airtable_sync:lead.created:<lead_id>`) and status data. No email, name, phone or answer value.
- `execution_logs`: 3 rows (delivery, cron_run, admin) with counts and ids only. SQL scan for email, last name, `555` and answer values (`ssd`, `not_working`) in outbox, execution_logs and funnel_events: 0 hits. Worker console output scanned for the same strings: 0 hits.
- `destination_state`: airtable_sync `calls_used` 1, `records_synced` 1, no pause.
- `funnel_events`: event names and step keys only.
- Airtable mock: exactly 1 request, `PATCH /v0/<base>/Leads` with `performUpsert.fieldsToMergeOn=['lead_id']`, field keys exactly the 15 `AIRTABLE_FIELDS`. None of the answer values appear in the body (the only "attorney" hit is the field name `attorney_flag`, value false).
- Meta was not part of the walk (disabled). The meta-enabled spec (3 tests) covers it against the mock.

## Exit criteria (TEST_STRATEGY section 5)
1. TC-E automated and green except the in-app browser pass: met for the specs that exist. TC-L/O/P/A are the other packages' Vitest suites; I did not re-run them.
2. Coverage thresholds: not measured.
3. Zero open P0: met (D-1 fixed). P1: none found. P2: D-2 fixed.
4. Security checklist (SECURITY_PRIVACY section 7): not done by me; the privacy checks above are partial evidence.
5. TASK_TRACKER evidence: lead's task.

## Not run
- Facebook/Instagram in-app browser pass (manual).
- Real cron firing (`wrangler dev --test-scheduled`); cron behaviour was driven through `POST /api/admin/outbox/process` (trigger `manual`).
- Webhook success path and receiver-side signature check (only "webhook down" was run).
- Lighthouse, 200-submission load test, bundle and Worker-bundle greps, coverage measurement.
- Firefox and WebKit (Chromium only).
- Turnstile, retention, erasure, CSV export correctness in E2E (backend Vitest owns these).
- Whether a stale answer (old `lastworked`) is dropped from the submitted body after changing an earlier answer was not asserted.
- Meta and Airtable are verified against local mocks only; no live verification.

## 2026-11-14 (later): backend and integration hardening pass

Backend/integration engineer. All local: `wrangler dev --local`, temp local D1, local mocks. No deploy, no remote D1, no login, no real Airtable/Meta/Slack.

| Command | Result |
|---|---|
| `npm run typecheck` | clean (backend and tests workspaces, tests now include `failure/` and `integration/`) |
| `npm run lint` | clean, 0 warnings |
| `npm run verify:schema` | all checks passed |
| `npm test` | backend 13 files / 176 tests passed; tests workspace 3 files / 25 tests passed |
| `npm run build` | passed |
| `npm run test:integration -w tests` | 5 files / 20 tests passed (about 23 s) |

Integration coverage (`tests/integration/`): retention end to end (dry run default, real run, logs/events/delivered-outbox pruning, dead rows kept); erasure (Airtable record deleted first, 404 and 5xx give 502 and keep the lead); webhook success with receiver-side HMAC verification and tamper rejection; real scheduled handler for both cron expressions via `/cdn-cgi/handler/scheduled`; Airtable 5xx backoff; record-cap pause and resume with `records_synced`; Slack-compatible alert (PII-free) plus dead-row list and replay; rate limits on leads and events; `GET /api/config` leaks no secrets.

Defects found and fixed in `backend/` (each with a test):
- Outbox rows were never pruned: delivered rows older than `LOG_RETENTION_DAYS` are now pruned (dead/pending kept).
- `POST /api/events` had no rate limit: added (429 with Retry-After).
- Record-cap resume could not recover: resume re-paused because `records_synced` stayed at the cap; resume now accepts `records_synced`.
- Turnstile outage behaviour was implicit: fail-open stays default, `TURNSTILE_FAIL_CLOSED=true` opt-in, documented.
Type-only fix in `tests/failure/failure-injection.spec.ts` (two `?? ` defaults, assertions unchanged) so it type-checks under the new tsconfig include.

Observations: the record cap pause is applied at the start of the NEXT outbox run after the cap is reached, not in the run that reaches it. The events rate limit is per isolate (best effort).

Not run in this pass: Playwright e2e and failure suites, live Airtable/Meta/Slack, real deploy, Facebook in-app browser, Lighthouse, load test.
