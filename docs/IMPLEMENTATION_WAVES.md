# IMPLEMENTATION_WAVES

Work packages for parallel Sonnet implementation agents. Written 2026-11-14 by the lead architect after the scaffold (M2) landed. Where this file and an older planning doc disagree, this file and `shared/` win.

## 0. Ground rules (every agent)

1. Edit only the paths your package owns (section 2). Everything else is read-only for you.
2. Never edit the frozen contract (section 1). If it blocks you, stop and write the request in your hand-off note; do not work around it.
3. Never run `npm install <pkg>`, never edit any `package.json`, `package-lock.json`, `tsconfig*.json`, `eslint.config.js`, `backend/wrangler.toml`, `backend/src/app.ts`, `backend/src/index.ts`, `backend/src/env.ts`. Dependencies you may use are already installed (section 3). Need another one: ask in the hand-off note.
4. No deploys, no `wrangler login`, no remote D1, no real Airtable or Meta calls, no global installs. Everything runs locally.
5. Before handing off, run from the repo root and paste the real output tail in your note: `npm run typecheck`, `npm run lint`, `npm test`, plus the package-specific commands listed below. Do not report a check you did not run. Do not weaken or delete a failing test to get green.
6. Privacy rules in `docs/SECURITY_PRIVACY.md` section 2 are binding, with the 2026-11-14 update at the top of that file. Short form: answers and contact data never go to Meta, logs, error messages, URLs, page titles or the outbox table. Answers never go to Airtable.
7. Test data is synthetic only: `example.com` addresses, `555-01xx` numbers.
8. Funnel content comes from `@funnel/shared`. Do not retype question text, options, routing, validation messages or consent text in your package.

## 1. Frozen interface contract (v1)

Owner: lead architect. Nobody else edits these.

| Contract | Location | What it fixes |
|---|---|---|
| Funnel flow data | `shared/src/flow/questions.ts`, `types.ts` | 22 question ids, text, options (value + label), routing rules |
| Flow engine | `shared/src/flow/engine.ts` | `resolveNext`, `validateAnswerPath`, `progressPercent`, `deriveLeadFlags`, `toReferenceFields` |
| Content | `shared/src/flow/content.ts` | Brand, start screen, headline variants, email/contact copy, consent registry, `checkRequiredConsents` |
| Validation | `shared/src/validation/*.ts` | `normalizeUsPhone`, `formatPhoneAsYouType`, `normalizeEmail`, `normalizeName`, error messages |
| Request schemas | `shared/src/schemas/lead.ts`, `events.ts` | `leadSubmissionSchema`, `funnelEventsBatchSchema`, `normalizeContact`, `eventIdFromIdempotencyKey` |
| HTTP types | `shared/src/api.ts` | Routes, error codes, response shapes, `PublicConfigResponse` |
| Outbound allowlists | `shared/src/integrations/destinations.ts` | Destinations, Airtable field list and limits, Meta key allowlist, `MetaSafeInput` |
| HTTP behavior | `docs/API_SPEC.md` | Status codes, processing order, admin endpoints |
| Database | `migrations/0001_init.sql`, `database/schema.sql` | Tables, columns, CHECK lists. New migrations are lead-only |
| Data layer | `backend/src/db/types.ts` | Repository interfaces and row types |
| Factory | `backend/src/db/index.ts` signature `createRepositories(db): Repositories` | WP-B fills the body |
| Outbox entry | `backend/src/outbox/index.ts` types + signature `processOutbox(env, options, deps?)` | WP-C fills the body |
| Retention entry | `backend/src/jobs/retention.ts` signature `runRetention(env, options, deps?)` | WP-E fills the body |
| Route mounts | `backend/src/app.ts`: `leadsRoutes`, `eventsRoutes`, `configRoutes`, `adminRoutes` export names and mount paths | Packages fill their module, keep the export name |
| Env | `backend/src/env.ts`, `backend/wrangler.toml`, `.env.example` | Variable names |
| Frontend routes | section 4, WP-A | `/`, `/q/<n>`, `/email`, `/contact`, `/result` |
| Test ids | section 4, WP-A "Selectors" | `data-testid` values used by WP-D |

Contract state at hand-over (run 2026-11-14, see CHANGELOG): `shared` 267 unit tests pass, `backend` 3 skeleton tests pass, `npm run verify:schema` 26 checks pass, typecheck, lint and frontend build pass, `wrangler dev` served the SPA and `/api/health` locally.

## 2. File ownership

| Path | Owner |
|---|---|
| `frontend/**` (except `package.json`, `tsconfig.json`) | WP-A |
| `backend/src/routes/leads.ts`, `events.ts`, `config.ts`, `backend/src/lib/**`, `backend/src/db/d1/**`, `backend/src/db/index.ts` (body only), `backend/src/db/fake.ts`, `backend/test/api/**`, `backend/test/db/**`, `backend/vitest.config.ts` | WP-B |
| `backend/src/outbox/**` (signature frozen), `backend/src/integrations/**`, `backend/test/outbox/**`, `backend/test/integrations/**` | WP-C |
| `tests/**` (except `package.json`, `tsconfig.json`) | WP-D |
| `backend/src/routes/admin/**`, `backend/src/jobs/**` (signature frozen), `backend/test/admin/**`, `scripts/admin/**`, `docs/RUNBOOK.md`, `docs/AIRTABLE_SETUP.md`, `docs/SUBMISSION_NOTE.md`, `docs/LOOM_SCRIPT.md`, `README.md` | WP-E |
| Everything else (root config, `shared/**`, `migrations/**`, `database/**`, `backend/src/app.ts|index.ts|env.ts|db/types.ts`, other docs, `TASK_TRACKER.md`, `CHANGELOG.md`) | Lead / integrator |

`backend/src/lib/**` is WP-B's. WP-C and WP-E must not import from it in wave 1 (it will not exist yet); put helpers you need under your own directory. The integrator de-duplicates in wave 3.

## 3. Installed dependencies (do not add more)

- root: TypeScript 6.0, Vitest 4.1, ESLint 10 + typescript-eslint
- shared: zod 4
- frontend: React 19, Vite 8, Tailwind 4 (`@tailwindcss/vite`), Testing Library (react, dom, user-event, jest-dom), jsdom. No router library: use the History API.
- backend: Hono 4, wrangler 4, `@cloudflare/workers-types`, `@cloudflare/vitest-pool-workers` (installed, not yet configured)
- tests: `@playwright/test`, `@axe-core/playwright`

Zod is v4 (`z.strictObject`, `z.iso.datetime()`, `z.uuid()`, issue code `'custom'`). Do not write zod 3 idioms from memory; check the installed typings.

## 4. Work packages

### Waves

| Wave | Runs in parallel | Starts when |
|---|---|---|
| 0 | Scaffold, contract, schema (done) | - |
| 1 | WP-A, WP-B, WP-C, WP-E, WP-D part 1 (mocks, harness, specs written against the contract) | now |
| 2 | Integrator merges wave 1, wires what needs wiring. WP-D part 2 runs the E2E and failure suites against the merged system and reports defects to owners | all wave-1 hand-offs in |
| 3 | Fix round by owners, security and privacy review, evidence into `TASK_TRACKER.md` | wave 2 report |

---

### WP-A Frontend UI

Owns: `frontend/**`.
Inputs: `@funnel/shared` (all content and validation), `docs/API_SPEC.md` sections 1-2, `docs/reverse-engineering/REPORT.md` and screenshots (behavior reference only: do not copy the reference's look, logo or brand), `docs/META_TRACKING_PLAN.md` section 2.

Build:
1. Start screen: headline (default, or `?p=<id>` via `findHeadlineVariant`), description, prompt, age question (`startQuestionText(parseAgeThreshold(f))` or the variant's `optinQuestion`), YES / NO. Both go to the first question. Disclaimer, important notice, benefit footnote with the SSA link, Terms and Privacy links.
2. Question screens rendered from `QUESTIONS` via `resolveNext`. One question per screen. Selecting an option shows a selected state, then auto-advances after 260 ms. `helpText` shown under the question where present.
3. Email step (`EMAIL_STEP_COPY`), validation with `normalizeEmail`, error clears on typing.
4. Contact step (`CONTACT_STEP_COPY`): first name, last name, phone with `formatPhoneAsYouType` and `normalizeUsPhone`; errors on submit and on blur for empty fields; consent text from `currentConsent('contact_tcpa')` rendered next to the submit button.
5. Submit: `POST /api/leads` with the body defined by `leadSubmissionSchema` and an `Idempotency-Key` header (UUID created once per session). The request is awaited. Disabled button and spinner while pending. On 5xx, network error or 429: retry up to 3 times with backoff using the same key, then show an error panel with a Retry button that reuses the same key. On 422: show field errors from `error.fields`. Navigate to `/result` only after a 200.
6. Result screen: short progress animation, then a confirmation built from local state. No rep persona, no "never shared" claim, no `tel:` link driven by a URL parameter (ASSUMPTIONS A-27).
7. Attribution: on first load read `utm_*`, `fbclid`, `gclid`, `p`, `f` from the query string, plus `document.referrer` and the landing URL without its query; derive `fbc` from `fbclid` when no `_fbc` cookie exists; then strip the query string with `history.replaceState`.
8. First-party events to `POST /api/events` (`funnelEventsBatchSchema`): `funnel_view`, `step_view`, `step_complete`, `email_view`, `contact_view`, `submit_attempt`, `submit_success`, `submit_error`, `result_view`. Best effort, batched, `keepalive`. Never include an answer value.
9. Meta Pixel loader behind `GET /api/config` (`meta.enabled`). Ships disabled. When enabled in a test: `autoConfig` off, `init` without user data, `PageView` once, `Lead` once after the 200 with `eventID = event_id` from the response, no other events, no parameters.
10. Privacy and Terms pages as static routes with placeholder text marked "DRAFT - not legal advice".

Fixed behavior:
- Routes: `/` start, `/q/<n>` where n is the question's `order` (1-22), `/email`, `/contact`, `/result`. History API, browser Back and Forward work. A visible Back control on question, email and contact screens.
- Guards: opening `/q/<n>`, `/email`, `/contact` or `/result` without the state that leads there redirects to `/`.
- State: answers, start answer, variant, attribution, idempotency key and session id live in `sessionStorage` under one key and are cleared after a successful submit. Email, names and phone are held in memory only. Nothing in `localStorage`, cookies, URL or `<title>`.
- `<title>` stays "Get Started" on every route.
- Progress bar uses `progressPercent`. It must never move backwards when going forward.
- Not carried over from the reference (defects): `?phone=`, `?rep=`, `?amount=`, `?timer=`, `test_client`, `ps_variable1/2` text overrides, debug `console.log`, GTM, Clarity, ipify, any third-party webhook.
- Design is yours: new palette, type and layout, mobile first, 44 px touch targets, visible focus, WCAG AA contrast.

Selectors (WP-D depends on these `data-testid` values): `start-yes`, `start-no`, `question` (with `data-question-id`), `option-<value>`, `back`, `progress` (with `aria-valuenow`), `email-input`, `email-error`, `email-submit`, `first-name-input`, `last-name-input`, `phone-input`, `first-name-error`, `last-name-error`, `phone-error`, `consent-text`, `contact-submit`, `submit-error`, `submit-retry`, `result`.

Acceptance:
- `npm run build -w frontend` passes; main JS at most 150 kB gzip (the skeleton that only imports shared is 72 kB; report the number).
- Component tests (Vitest + Testing Library, jsdom) cover: one full walk through the UI; the conditional step (question 6); email errors; phone errors including `25550100100` rejected with all digits still visible; consent text equals the registry text; submit retry reuses one idempotency key; 422 field errors shown; guard redirects.
- No string from `QUESTIONS`, consent or validation messages is duplicated in `frontend/src` (grep check in your note).
- No request to any host other than the page origin when Meta is disabled (asserted in a test with a fetch spy).

### WP-B Backend API + D1

Owns: `backend/src/routes/leads.ts`, `events.ts`, `config.ts`, `backend/src/lib/**`, `backend/src/db/d1/**`, `backend/src/db/index.ts` body, `backend/src/db/fake.ts`, `backend/test/api/**`, `backend/test/db/**`, `backend/vitest.config.ts`.
Inputs: `docs/API_SPEC.md`, `backend/src/db/types.ts`, `database/schema.sql`, `@funnel/shared`.

Build:
1. `createRepositories(db)`: D1 implementation of every interface in `db/types.ts`. Bound parameters only. `insertLeadBundle` is one `db.batch`. `claimDue` is a single `UPDATE ... RETURNING` (or an equivalent that a concurrency test proves safe).
2. `backend/src/db/fake.ts`: an in-memory `Repositories` that passes the same behavioral test suite as the D1 one. Publish it early: WP-C and WP-E may copy its shape for their own tests but must not import it until wave 2.
3. `POST /api/leads` exactly in the order of API_SPEC section 2: size and content-type checks, strict schema, honeypot, minimum fill time, rate limit, optional Turnstile (fail open on verifier error), `checkRequiredConsents`, normalization, `request_hash`, `dedupe_key`, flags from `deriveLeadFlags`, one batch insert, respond, then `ctx.waitUntil(processOutbox(env, { trigger: 'inline', leadId }))`.
4. Stored answers: one `lead_answers` row per submitted answer (`question_key` = question id, `answer_value` = option value, `step_index` = position starting at 1) plus `start_age_gate` at index 0. `leads.attorney_represented` from the flag. `qualification_status` stays `'unknown'`.
5. Outbox rows at insert: `airtable_sync` when `AIRTABLE_ENABLED=true` and base id and token are set; `meta_capi` when `META_ENABLED=true` and pixel id and token are set; `webhook` when `LEAD_WEBHOOK_URL` is set. None otherwise.
6. `POST /api/events`, `GET /api/config`.
7. Switch `backend/vitest.config.ts` to the Workers pool for `test/db/**` and `test/api/**` so they run on real local D1 with the migration applied. Keep `test/health.test.ts` green. If the pool cannot be made to work on this machine, say so plainly and run the same suites against `node:sqlite` behind a D1-shaped adapter; do not claim D1 coverage you do not have.

Acceptance:
- TEST_STRATEGY cases TC-L1 to TC-L15 automated, with TC-L12 replaced by: "attorney = yes is stored, flagged, and accepted with the same 200".
- Lead with `25550100100` as phone is rejected with 422 and `fields["contact.phone"]`.
- Injected batch failure gives 503 and zero rows in every table, and `processOutbox` was not called.
- A throwing or hanging `processOutbox` does not change the HTTP response.
- Repository tests: atomic insert, both unique-violation kinds distinguished, lease expiry reclaim, two concurrent claims never return the same row, `defer` gives the attempt back, `destinationState.get` rolls the month over and clears a `monthly_quota` pause.
- No answer value, name, email or phone appears in any log call or error response (test with a console spy).

### WP-C Outbox, cron, Airtable sync, Meta (disabled)

Owns: `backend/src/outbox/**`, `backend/src/integrations/**`, `backend/test/outbox/**`, `backend/test/integrations/**`.
Inputs: `backend/src/db/types.ts`, `shared/src/integrations/destinations.ts`, ARCHITECTURE sections 4 and 4a, `docs/META_TRACKING_PLAN.md`, `docs/COST_VERIFICATION.md` (Airtable section), API_SPEC sections 5 and 6.

Build:
1. `processOutbox`: claim, dispatch by destination, record outcome and an `execution_logs` row per attempt and per run. Never throws. Honors `OutboxDeps` so tests inject repositories, `fetch` and the clock. Backoff per ARCHITECTURE section 4 as a pure, unit-tested module.
2. Airtable mirror (`airtable_sync`), per ARCHITECTURE section 4a:
   - Cron only. An inline run never claims `airtable_sync` rows.
   - Before claiming, read `destinationState.get('airtable_sync', now)`. If `paused_until` is in the future, or `calls_used >= AIRTABLE_MONTHLY_CALL_BUDGET`, or `records_synced >= AIRTABLE_MAX_RECORDS`: claim nothing, make no HTTP call, set or keep the pause (`monthly_quota` until the first millisecond of the next UTC month; `record_cap` with no end time), write one `paused` log row per run, and count the rows as `deferred`.
   - Otherwise claim up to 10 rows, load `getAirtableViews`, and send ONE request for the whole batch: `PATCH {AIRTABLE_API_BASE}/v0/{base}/{table}` with `performUpsert.fieldsToMergeOn = ['lead_id']` and up to 10 records containing only `AIRTABLE_FIELDS`. One request per cron run at most. `recordCallStarted` before the request, `recordCallResult` after.
   - 2xx: mark every row delivered with the returned record id in `external_ref`.
   - 429: `defer` every row (attempt given back). First 429 in a row: pause `rate_limit` for 60 s. Third consecutive 429, or a 429 whose body indicates the monthly limit: pause `monthly_quota` until the next UTC month. No retry inside the same run.
   - 5xx, network error, timeout (10 s): `markRetry` with backoff. 401, 403, 404, 422: `markDead` for every row in the batch and write one `error` log; these mean misconfiguration.
   - Rows whose lead was erased meanwhile are cancelled.
   - Upsert semantics and the exact 429 body for the monthly limit are UNVERIFIED against live Airtable (no account is used). Keep the body detection in one small function and say so in your note.
3. Meta CAPI (`meta_capi`): `buildMetaLeadEvent(input: MetaSafeInput)` constructs the payload from the allowlist only. Sender posts to `{META_API_BASE}/{version}/{pixel}/events`. Skipped (`cancelled`) unless `META_ENABLED=true` and pixel id and token are set. Loads `getMetaView` only. Retry classification per META_TRACKING_PLAN section 5. Verified against the local mock only; never call graph.facebook.com.
4. Webhook (`webhook`): signed delivery per API_SPEC section 5. Answers excluded.

Acceptance:
- TEST_STRATEGY TC-O1 to TC-O12 automated against a fake `Repositories`.
- Airtable tests with a mocked `fetch`: 23 pending rows over three runs produce exactly 3 requests of 10, 10 and 3 records; paused state produces zero requests and zero attempt changes; 429 leaves `attempts` unchanged and sets the pause; budget reached mid-month pauses until the 1st of next month and resumes after rollover; record cap pauses without end; request body keys are a subset of `AIRTABLE_FIELDS`; no code path in the Airtable module reads `lead_answers`.
- Meta tests: for randomized inputs, payload keys are a subset of `META_EVENT_KEYS` / `META_USER_DATA_KEYS` / `META_TOP_LEVEL_KEYS`; with `META_ENABLED=false` zero requests are made; 500 then 200 gives one delivered row and two logs; same `event_id` and `event_time` on retry.
- Your note states in one line: "Meta and Airtable verified against local mocks only; no live verification."

### WP-D Tests (Playwright + cross-package Vitest)

Owns: `tests/**`.
Inputs: this file (routes, selectors), `docs/TEST_STRATEGY.md`, `docs/API_SPEC.md`, REPORT.md table.

Part 1 (wave 1, no dependency on other packages' code):
1. `tests/mocks/`: two small Node HTTP servers. `airtable-mock` (records requests, configurable: ok, 429 rate limit, 429 monthly limit, 500, timeout, record-cap error). `meta-mock` (records requests, configurable status). Each exposes `/__requests` and `/__reset`.
2. `tests/playwright.config.ts`: `webServer` that builds the frontend, applies the migration to a fresh local D1 and starts `wrangler dev` on 8787 with `.dev.vars` pointing `AIRTABLE_API_BASE` and `META_API_BASE` at the mocks.
3. Specs written against the contract: happy path; one spec per branch of the REPORT.md table (generate paths from `@funnel/shared`, cover every routing case at least once, including question 6 with all three question-2 answers and attorney = yes); email and phone validation; submit failure then retry (route the API to fail twice); duplicate submit; direct-access guards; Back and Forward; attribution captured then URL cleaned; no third-party requests with Meta disabled; with Meta enabled against the mock, only `PageView` and `Lead` with matching event ids and no answer or contact data in any request; axe scan of every screen type.

Part 2 (wave 2, after merge): run everything, file defects per owner, write the real output summary to `tests/RESULTS.md` and report against the exit criteria in TEST_STRATEGY section 5. Failure-injection suite: Meta mock 500 and timeout, Airtable mock 429 and monthly limit, webhook down; assert no lead is lost and Airtable call counts stay within budget.

Acceptance:
- Part 1: `npm run typecheck -w tests` passes; mocks have their own passing tests; specs listed with which contract item each one covers. State clearly that specs have not been run end to end yet.
- Part 2: real Playwright output attached. Anything not run is listed as not run.

### WP-E Admin, export, docs

Owns: `backend/src/routes/admin/**`, `backend/src/jobs/**`, `backend/test/admin/**`, `scripts/admin/**`, `docs/RUNBOOK.md`, `docs/AIRTABLE_SETUP.md`, `docs/SUBMISSION_NOTE.md`, `docs/LOOM_SCRIPT.md`, `README.md`.
Inputs: API_SPEC section 3, `backend/src/db/types.ts`, `shared` (for `toReferenceFields`, `AIRTABLE_FIELDS`), ASSIGNMENT_BRIEF.

Build:
1. Admin auth middleware: bearer token, constant-time compare, 401 otherwise, every call logged without PII, `Cache-Control: no-store`.
2. Leads list, detail, export (`format=csv|json`, date range, `include_answers`, `include_consents`). Export reads D1 only and works with Airtable disabled or paused. With `include_answers=1`, one column per reference field name via `toReferenceFields`, plus `attorney_represented`. CSV cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'`.
3. Outbox list, replay one, bulk replay, manual process; destination state view; `POST /api/admin/destinations/:destination/resume` and `/pause`.
4. Erasure: if the lead has a delivered `airtable_sync` row, delete the Airtable record first (one API call, counted in `destination_state`); if that call fails, return 502 `UPSTREAM_FAILED` and delete nothing. Then hard-delete in D1.
5. `runRetention`, stats endpoint (leads per day, outbox by destination and status, oldest pending age, dead count, Airtable calls used this month and records synced, pause state, funnel step counts by variant).
6. `scripts/admin/*.mjs`: export, replay, stats against a base URL and token from the environment.
7. Docs: README (setup, commands, architecture in ten lines, what is and is not verified), RUNBOOK, AIRTABLE_SETUP (table and field definitions matching `AIRTABLE_FIELDS`, token scopes, what happens at the limits), SUBMISSION_NOTE (one page: assumptions, trade-offs, extras; must state that Meta was verified against a local mock only and why match quality is low by design), LOOM_SCRIPT (5-minute outline).

Acceptance:
- Admin tests against a fake `Repositories`: auth, export equals seeded data, formula-injection cells neutralized, answers absent unless requested, replay state rules (409 cases), erasure leaves zero rows and refuses on Airtable failure, retention dry run changes nothing.
- Docs contain no claim of a deployment, a live Meta event, or a live Airtable sync unless a later task actually produced the evidence. Every command in RUNBOOK is marked "run locally on <date>" or "not run".

## 5. Hand-off note format (each package)

```
Package: WP-X
Files changed: <list>
Commands run and result: <command> -> <pass/fail + last lines>
Not run / not verified: <list, or "none">
Contract change requests: <list, or "none">
Known gaps: <list>
```

## 6. Integration checklist (lead, wave 2)

- Replace WP-C / WP-E local fakes with WP-B's `db/fake.ts` where they diverge; rerun all suites.
- `npm run typecheck && npm run lint && npm run verify:schema && npm test && npm run build`.
- Start `wrangler dev` with local D1; walk one lead by hand; check rows in every table.
- Grep the built bundle and the Worker bundle for: the reference brand name, `graph.facebook.com` calls outside the Meta module, any `console.log` with request bodies.
- Update `TASK_TRACKER.md` evidence and `CHANGELOG.md`.
