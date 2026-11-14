# TEST_STRATEGY

Goal: prove the three properties that matter most - (1) no accepted lead is ever lost, (2) nothing sensitive reaches Meta, (3) retries/dedupe/replay behave deterministically - and keep the funnel usable.

## 0. Update 2026-11-14 (overrides conflicting text below)

Paths: `apps/web` is `frontend/`, `apps/api` is `backend/`, `packages/shared` is `shared/`, E2E lives in `tests/`. Streams WS-x are now work packages WP-A to WP-E (docs/IMPLEMENTATION_WAVES.md).

Already automated and passing (run 2026-11-14): `shared/test` (267 tests: every REPORT.md row, every option's routing, graph properties, phone and email normalizers, lead schema, consent registry, allowlists); `backend/test/health.test.ts` (3); `npm run verify:schema` (26 checks). Nothing else in this document has been run yet.

Changed cases:
- TC-L12 becomes: attorney = yes is accepted with the same 200, `attorney_represented = 1`, answer and firm stored.
- TC-L6 adds: an answer list that is not a complete walk of the flow is 422.
- TC-E2 (disqualify path) is removed: there is no disqualification. Replaced by one E2E per routing branch of the REPORT.md table.
- TC-E7 uses `?p=` and `?f=`.
- TC-P4 becomes: no contact data in any browser storage; answers only in `sessionStorage` and gone after a successful submit.
- TC-P6 becomes: webhook body never has an `answers` key.
- TC-E10 adds: phone `25550100100` shows an error with all 11 digits still in the field.

New cases (Airtable mirror, against the local mock):
| ID | Case | Expected |
|----|------|----------|
| TC-AT1 | 23 pending rows, three cron runs | 3 requests with 10, 10, 3 records; all delivered |
| TC-AT2 | Request body | keys subset of `AIRTABLE_FIELDS`; no answer value present |
| TC-AT3 | 429 rate limit | rows back to pending with unchanged `attempts`; destination paused 60 s; no second request in the run |
| TC-AT4 | Monthly limit (budget reached, monthly-limit 429, or third 429 in a row) | paused until the first millisecond of the next UTC month; zero requests while paused; `attempts` unchanged; resumes after rollover |
| TC-AT5 | Record cap reached | paused with `record_cap`; resumes only after admin resume |
| TC-AT6 | Timeout after Airtable applied the write, then retry | same `lead_id` upserted, no duplicate record in the mock |
| TC-AT7 | 500 | retried with backoff; attempts consumed |
| TC-AT8 | 401 or 422 | rows dead; error logged; replay after fix delivers |
| TC-AT9 | Airtable paused or down | intake returns 200, admin export returns all leads |
| TC-AT10 | Erasure of a mirrored lead, Airtable delete fails | 502, nothing deleted in D1 |

Meta: every Meta test runs against the local mock or a mocked `fetch`. The manual Test Events row in the table below is dropped (no account).

## 1. Levels and tools

| Level | Tool | Scope | Owner | Runs |
|-------|------|-------|-------|------|
| Static | `tsc --noEmit`, ESLint, Prettier check | all packages | each stream | pre-commit, CI |
| Unit | Vitest (node) | pure logic: schemas, normalization, qualification rules, backoff, payload builders, signature, CSV escaping, funnel step machine | owning stream | CI |
| Integration | Vitest + Cloudflare Workers test pool (local workerd + local D1, migrations applied per test file) | routes + repositories + outbox processor with outbound `fetch` mocked | WS-B/C/D/E | CI |
| Component | Vitest + Testing Library (jsdom) | form validation, consent UI, step navigation | WS-A | CI |
| E2E | Playwright against `wrangler dev` (local D1), Chromium + WebKit mobile viewport | full journeys, network capture | WS-G | CI (Chromium), local (both) |
| Manual | Checklist | in-app browsers, Meta Test Events, production smoke | WS-G + user | M10 |

All tests are free to run locally. CI minutes: TO VERIFY (see docs/COST_VERIFICATION.md); if constrained, E2E runs locally only and evidence is attached to TASK_TRACKER.

Time control: code takes a `now()` dependency; tests inject a clock. Outbound HTTP is always mocked in automated tests (no real Meta/webhook calls).

## 2. Critical test cases

### Lead intake
| ID | Case | Expected |
|----|------|----------|
| TC-L1 | Valid submission | 200; one row each in leads/attribution, N answers, required consents, one outbox row per configured destination |
| TC-L2 | Same key, same body, sent 3 times (incl. concurrently) | one lead; all responses 200 identical |
| TC-L3 | Same key, different body | 409 `IDEMPOTENCY_CONFLICT`; DB unchanged |
| TC-L4 | New key, same email+phone (different casing/format) | 200; no new lead; `duplicate_count=1`; no new outbox rows |
| TC-L5 | Missing/false required consent | 422 `CONSENT_REQUIRED`; zero rows |
| TC-L6 | Unknown question key / answer value / extra field | 422; zero rows |
| TC-L7 | Honeypot filled; fill time below minimum | 403; zero rows |
| TC-L8 | Turnstile verifier times out | 200; lead stored with `spam_check='unverified'` |
| TC-L9 | Turnstile rejects token | 403; zero rows |
| TC-L10 | D1 batch fails (injected) | 503; zero rows; no outbound fetch made |
| TC-L11 | Integration throws / hangs inside `waitUntil` | response already 200; lead present; outbox row retried later |
| TC-L12 | Client says qualified but answers disqualify | server stores `disqualified` |
| TC-L13 | Body > 16 KB; wrong content type; invalid JSON | 413; 415; 400 |
| TC-L14 | Rate limit exceeded | 429 with `Retry-After` |
| TC-L15 | Response for new vs duplicate | byte-identical apart from `request_id` and `event_id` |

### Outbox
| ID | Case | Expected |
|----|------|----------|
| TC-O1 | Destination 200 | `delivered`, `delivered_at` set, one success log |
| TC-O2 | 500 then 200 | attempt 1 -> `pending` with `next_attempt_at` in backoff window; attempt 2 -> `delivered`; two logs |
| TC-O3 | Always 500 | `dead` after `max_attempts`; attempts logged; schedule matches policy within jitter |
| TC-O4 | 400 from destination | `dead` immediately |
| TC-O5 | Timeout | treated as retryable |
| TC-O6 | Two processors claim concurrently | each row claimed by exactly one |
| TC-O7 | Processor crashes after claim (lease expires) | row reclaimed on a later run |
| TC-O8 | Replay dead row; bulk replay | `pending`, attempts reset, `replay_count+1`; delivered on next run |
| TC-O9 | Replay `processing` or `delivered` without force | 409 `INVALID_STATE` |
| TC-O10 | Destination unconfigured at insert / at send | no row created / row `cancelled` |
| TC-O11 | Lead erased while event pending | rows removed; processor does not send |
| TC-O12 | Batch limit | at most `OUTBOX_BATCH_SIZE` rows per run, oldest due first |

### Privacy (mandatory gates)
| ID | Case | Expected |
|----|------|----------|
| TC-P1 | CAPI payload for randomized leads (property test) | keys subset of allowlist; serialized payload contains none of the lead's answers, name, email, phone, postal code, nor SHA-256 of them |
| TC-P2 | E2E network capture with Pixel enabled (mock Pixel endpoint) | requests only to allowlisted hosts; no forbidden values in URL/body; page URL sent has no query string |
| TC-P3 | E2E with tracking disabled | zero third-party requests |
| TC-P4 | Storage inspection after full funnel | no answers/contact in localStorage, sessionStorage, cookies, URL, title |
| TC-P5 | Log inspection after suite | `execution_logs`, `outbox.last_error`, captured console output contain no fixture PII/answers |
| TC-P6 | Webhook with `WEBHOOK_INCLUDE_ANSWERS=false` | no `answers` key |
| TC-P7 | Built bundle scan | no GTM/GA/Clarity hosts, no secrets, no reference-brand strings |

### Admin and retention
| ID | Case | Expected |
|----|------|----------|
| TC-A1 | No/invalid token on every admin route | 401 |
| TC-A2 | Export CSV/JSON for range | matches DB; formula-leading cells neutralized; action logged |
| TC-A3 | Erase lead | zero rows in leads/answers/consents/attribution/outbox for id; second call 404 |
| TC-A4 | Retention at T+91 days (injected clock) | answers/consents/attribution deleted; lead anonymized; dedupe key replaced; same contact can submit again |
| TC-A5 | Retention dry run | counts returned; DB unchanged |
| TC-A6 | Stats | counts match seeded data |

### Frontend / E2E journeys
| ID | Journey | Expected |
|----|---------|----------|
| TC-E1 | Happy path mobile viewport | thank-you shown; lead in D1 |
| TC-E2 | Disqualifying first answer | not-eligible screen; no lead; `disqualified_view` event |
| TC-E3 | Back navigation and answer change | final answers stored reflect last choices |
| TC-E4 | API 503 twice then 200 | single lead; user sees success |
| TC-E5 | API permanently failing | error state with retry; no data lost in form |
| TC-E6 | Double-click submit | one request in flight; one lead |
| TC-E7 | Variant via `?v=` and random | variant recorded; URL cleaned |
| TC-E8 | Pixel script blocked | journey unaffected |
| TC-E9 | Keyboard-only + axe scan on each screen | no serious/critical violations; focus moves to new step heading |
| TC-E10 | Invalid email/phone | inline errors; no request sent |

## 3. Non-functional checks

- Performance: Lighthouse (mobile) on built app served by `wrangler dev`: performance >= 90, accessibility >= 95. Bundle size budget checked in CI.
- Load sanity (local only): 200 sequential + 20 concurrent submissions against local D1; no errors, no duplicates. No load tests against production (free-tier limits).
- Compatibility: manual pass in Facebook/Instagram in-app browser on iOS and Android before launch.

## 4. Test data

Synthetic only. Emails `*@example.com`, phones in the 555-01xx range, names from a fixed fixture list. Factories live in `tests/fixtures` (WS-G) and `apps/api/src/**/__fixtures__` (owning stream).

## 5. Exit criteria (M9)

1. All TC-L, TC-O, TC-P, TC-A cases automated and green; TC-E automated except the in-app browser pass.
2. Coverage: >= 90% lines on `apps/api/src/outbox`, `integrations`, `routes/leads.ts`, and shared schemas; >= 70% overall. Coverage is a floor, not the goal.
3. Zero open P0 defects; P1 defects have an owner and a decision.
4. Security checklist (docs/SECURITY_PRIVACY.md section 7) complete.
5. Evidence column in TASK_TRACKER filled for every P0 task.

## 6. Production smoke test (M10, T-102)

1. `GET /api/health` returns 200.
2. Submit one synthetic lead through the UI; confirm via `GET /api/admin/leads`.
3. Confirm outbox rows reach `delivered` (or `cancelled` if destinations unconfigured); if Meta is configured, confirm the event in Test Events using the test code, then remove the code.
4. Force one failure (temporarily wrong webhook URL), observe retry then manual replay.
5. Export CSV, then erase the synthetic lead and verify it is gone.
6. Confirm cron executions appear in `execution_logs` (`kind='cron_run'`).
7. Record results in `docs/evidence/smoke-<date>.md`.
