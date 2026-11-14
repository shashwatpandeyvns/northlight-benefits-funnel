# TASK_TRACKER

Status values: `todo`, `in progress`, `blocked`, `done`, `dropped`. Priority: P0 (must), P1 (should), P2 (nice to have).
A task is `done` only with evidence that was actually produced. Evidence dated 2026-11-14 below was run on the local Windows machine (Node 24.19, npm 11.17) by the lead architect.
Work packages (WP-A to WP-E) are defined in docs/IMPLEMENTATION_WAVES.md.

## CURRENT STATUS (2026-11-14, supersedes the stale per-task table and log below)

The task table and the "Not verified" list further down were written before wave 1 and are NOT updated row by row; read this section instead.

Done, with evidence:
- M3-M5 and M6-M8 code merged (backend, frontend, outbox/Airtable/Meta, admin). Root `typecheck`, `lint`, `verify:schema`, `build` pass; unit tests: shared 267, frontend 39, backend 157, test mocks 25.
- Playwright E2E 265/265 against local mocks; failure-injection 7/7 after the D-2 fix (see tests/RESULTS.md, docs/TEST_REPORT.md).
- Deployed to Cloudflare (Free plan): Worker `shashwat-funnel`, D1 `benefits-funnel` migrated, secrets ADMIN_TOKEN and DEDUPE_PEPPER set. Live URL https://shashwat-funnel.funnel-backend.workers.dev. Live smoke: health 200, funnel page 200, admin 401 without token / 200 with it, one real-Chromium desktop submission of two synthetic leads stored, then erased. See docs/DEPLOYMENT.md.
- Defects D-1 (entry exported a constant, blocked deploy) and D-2 (Airtable resume left rows deferred) fixed.

Open:
- Airtable not connected (needs Base ID, table name, token as Worker secret); no live Airtable call has ever been made. Upsert and monthly-limit 429 behavior unverified.
- Meta Pixel/CAPI disabled by user decision; verified against a local mock only.
- GitHub repo not created or pushed (needs user's repo URL and login). CI never run.
- Not run: real cron firing, Firefox/WebKit, Lighthouse, load test, in-app browser pass, retention/erasure end to end, webhook success path, mobile on the live site.
- Legal copy is DRAFT; "$4,152" claim unverified; 13 npm dev advisories unreviewed.
- Loom video (user records, script in docs/LOOM_SCRIPT.md) and final one-page note not finished.

## Verification log (2026-11-14, local, early M2 snapshot)

| Command | Result |
|---|---|
| `npm install` | exit 0. npm reported 13 advisories (7 moderate, 6 high) in dev tooling, not reviewed. Postinstall scripts of esbuild and workerd were not run (npm 11 allow-scripts); both tools still worked |
| `npm run typecheck` | exit 0 (shared, frontend, backend, tests) |
| `npm run lint` | exit 0 |
| `npm test` | shared: 4 files, 267 tests passed. backend: 1 file, 3 tests passed |
| `npm run verify:schema` | 26 of 26 checks passed (both SQL files load in SQLite via `node:sqlite`, define identical objects, constraints behave, CHECK lists match shared constants) |
| `npm run build` | frontend build ok: JS 229.71 kB (71.67 kB gzip) for the placeholder page |
| `wrangler d1 migrations apply DB --local` | 32 commands executed on a local-only database |
| `wrangler dev --local` + curl | `/api/health` 200 with `X-Request-Id`; `/` served the SPA; `/contact` fell back to the SPA; `/api/nope` 404 JSON. Local process only, stopped afterwards |
| Mutation check | Removing one routing rule from `questions.ts` made 2 tests fail; restored, 267 pass |

Not run: GitHub Actions workflow (no remote), Playwright (no specs yet), Workers-pool D1 tests (not configured yet), anything on Cloudflare, Airtable or Meta.

## Tasks

| ID | MS | Task | Pri | Owner | Status | Acceptance criteria | Evidence |
|----|----|------|-----|-------|--------|---------------------|----------|
| T-001 | M0 | Planning docs | P0 | Lead | done | Files exist and agree with each other | PROJECT_PLAN, REQUIREMENTS, DECISIONS, ASSUMPTIONS, RISK_REGISTER, CHANGELOG updated 2026-11-14 |
| T-002 | M0 | Architecture comparison and selection | P0 | Lead | done | ARCHITECTURE.md with options, diagrams, data flow | ARCHITECTURE.md (sections 1-7, 4a added) |
| T-003 | M0 | API spec, schema, tracking, security, test strategy docs | P0 | Lead | done | Docs exist | docs/API_SPEC.md, database/schema.sql, migrations/0001_init.sql, docs/META_TRACKING_PLAN.md, docs/SECURITY_PRIVACY.md, docs/TEST_STRATEGY.md |
| T-010 | M1 | Reverse-engineer the reference funnel | P0 | RE agent | done | Every step documented with evidence labels | docs/reverse-engineering/REPORT.md + screenshots. Question table spot-checked by the lead against `tools/re/raw-desktop.json` and the reference router: all 22 rows agree |
| T-011 | M1 | Verify free-tier limits | P0 | Cost agent | done | Source and date per limit | docs/COST_VERIFICATION.md. Many cells remain UNVERIFIED by that agent (card requirement, commercial-use terms); see R-20 |
| T-012 | M1 | Freeze requirements on the user decisions | P0 | Lead | done | No provisional markers | REQUIREMENTS.md "FROZEN 2026-11-14" |
| T-013 | M1 | Funnel content defined | P0 | Lead | done | Content exists as data | `shared/src/flow/questions.ts`, `content.ts`. Replaces the planned FUNNEL_CONTENT.md. Legal sign-off still open (OQ-5) |
| T-020 | M2 | Workspaces, tsconfig, ESLint, .gitignore, `git init` | P0 | Lead | done | typecheck and lint pass | Verification log. `git init -b main` done; nothing committed |
| T-021 | M2 | Frontend skeleton (Vite, React, TS, Tailwind) | P0 | Lead | done | build produces dist | Verification log |
| T-022 | M2 | Backend skeleton (Hono, wrangler.toml, health route, route and job stubs) | P0 | Lead | done | `wrangler dev` serves SPA and health | Verification log |
| T-023 | M2 | Vitest Workers pool with local D1 | P0 | WP-B | todo | Sample test hitting D1 passes | Package installed only. Moved to WP-B |
| T-024 | M2 | `shared` contract v1: flow data, engine, validators, schemas, HTTP types, allowlists | P0 | Lead | done | Tests pass incl. every REPORT.md row | 267 tests: `shared/test/flow.report.test.ts`, `flow.branching.test.ts`, `validation.test.ts`, `schemas.test.ts` |
| T-025 | M2 | CI workflow | P1 | Lead | todo | Green run on GitHub | `.github/workflows/ci.yml` written, never run |
| T-026 | M2 | Schema updated for the decisions; both SQL files verified in SQLite | P0 | Lead | done | Both load, are identical in effect | `npm run verify:schema` 26/26 |
| T-027 | M2 | Data-layer and outbox contracts published | P0 | Lead | done | Types compile; stubs mounted | `backend/src/db/types.ts`, `outbox/index.ts`, `jobs/retention.ts`, `app.ts` |
| T-028 | M2 | docs/IMPLEMENTATION_WAVES.md | P0 | Lead | done | Packages, ownership, inputs, acceptance, contract | File exists |
| T-030 | M3 | D1 repositories for every interface in `db/types.ts` | P0 | WP-B | todo | Repository tests pass on local D1 | |
| T-031 | M3 | In-memory fake `Repositories` passing the same suite | P0 | WP-B | todo | Shared behavioral suite green for both | |
| T-032 | M3 | Atomic `insertLeadBundle`, typed conflict results | P0 | WP-B | todo | All-or-nothing; idempotency hit vs duplicate contact distinguished | |
| T-033 | M3 | Outbox claim with lease, retry, dead, defer, replay | P0 | WP-B | todo | Lease reclaim and concurrent-claim tests pass; `defer` gives the attempt back | |
| T-034 | M3 | Destination state: monthly rollover, pause, resume | P0 | WP-B | todo | Rollover clears a `monthly_quota` pause | |
| T-040 | M4 | Request pipeline: size limit, content type, error envelope, security headers | P0 | WP-B | todo | Each error code matches API_SPEC | |
| T-041 | M4 | `POST /api/leads` validation with shared schema and answer-path check | P0 | WP-B | todo | Valid and invalid matrix; `25550100100` rejected | |
| T-042 | M4 | Consent enforcement and evidence (text, SHA-256, IP, UA, time) | P0 | WP-B | todo | Missing consent 422, nothing stored | |
| T-043 | M4 | Idempotency and dedupe | P0 | WP-B | todo | Replay identical; conflicting body 409; duplicate contact creates nothing new | |
| T-044 | M4 | Persist then dispatch (`waitUntil`) | P0 | WP-B | todo | Throwing or hanging processor does not change the response | |
| T-045 | M4 | Attorney flag and answers stored; no disqualification | P0 | WP-B | todo | attorney = yes gives 200, `attorney_represented = 1`, answers stored | |
| T-046 | M4 | Abuse controls: honeypot, fill time, Turnstile fail-open, rate limit | P1 | WP-B | todo | Test per control | |
| T-047 | M4 | `POST /api/events`, `GET /api/config` | P1 | WP-B | todo | Strict schema; config has no secrets | |
| T-050 | M5 | Funnel state machine on shared data, History API routes, guards, Back | P0 | WP-A | todo | Component tests incl. question 6 context rule | |
| T-051 | M5 | Screens: start, 22 questions, email, contact, result, legal pages | P0 | WP-A | todo | Full walk passes in jsdom | |
| T-052 | M5 | Headline variants (`?p=`), age override (`?f=`) | P1 | WP-A | todo | Variant recorded on the lead | |
| T-053 | M5 | Awaited submit, retry with one idempotency key, error panel | P0 | WP-A | todo | 503, 503, 200 gives one request key and one success | |
| T-054 | M5 | Attribution capture then URL cleanup | P0 | WP-A | todo | Stored on lead; address bar clean | |
| T-055 | M5 | Consent disclosure from the registry; phone mask without digit loss | P0 | WP-A | todo | Text equals registry; over-long input stays visible and is rejected | |
| T-056 | M5 | Accessibility and bundle size | P1 | WP-A | todo | axe clean; JS at most 150 kB gzip | |
| T-060 | M6 | Backoff module | P0 | WP-C | todo | Schedule and classification unit tests | |
| T-061 | M6 | Outbox processor with execution logs | P0 | WP-C | todo | TC-O1 to TC-O12 | |
| T-062 | M6 | Airtable mirror: batch of 10, one call per run, upsert on `lead_id` | P0 | WP-C | todo | 23 rows give 3 calls (10, 10, 3) against a mock | |
| T-063 | M6 | Airtable quota handling: budget, 429, record cap, pause without burning attempts, resume after month reset | P0 | WP-C | todo | Paused state makes zero calls and changes no attempt counter | |
| T-064 | M6 | Webhook destination, signed | P1 | WP-C | todo | Signature verified by a test receiver | |
| T-070 | M7 | Meta CAPI builder with allowlist, sender behind `META_ENABLED` | P0 | WP-C | todo | Property test on keys; zero requests when disabled | |
| T-071 | M7 | Browser Pixel loader behind `/api/config`, disabled by default | P0 | WP-A | todo | No third-party request when disabled; only PageView and Lead against the mock when enabled | |
| T-072 | M7 | First-party funnel events | P1 | WP-A | todo | Rows in `funnel_events`, no answer values | |
| T-073 | M7 | Verify CAPI in Meta Test Events | P1 | - | dropped | User skipped the Meta account. Never claim live verification | Decision D-023 |
| T-080 | M8 | Admin auth and audit log | P0 | WP-E | todo | 401 without token; action logged | |
| T-081 | M8 | Leads list, detail, CSV and JSON export from D1 | P0 | WP-E | todo | Export equals seed; formula cells neutralized; works with Airtable off | |
| T-082 | M8 | Outbox list, replay, manual process, destination pause and resume | P0 | WP-E | todo | Dead row replayed and delivered in test | |
| T-083 | M8 | Erasure incl. Airtable record | P0 | WP-E | todo | Zero rows left; refuses when the Airtable delete fails | |
| T-084 | M8 | Retention job | P0 | WP-E | todo | Dry run changes nothing; purge works with an injected clock | |
| T-085 | M8 | Stats endpoint, CLI scripts | P2 | WP-E | todo | Scripts run against local dev | |
| T-086 | M8 | README, RUNBOOK, AIRTABLE_SETUP, SUBMISSION_NOTE, LOOM_SCRIPT | P0 | WP-E | todo | No unverified claims | README skeleton exists |
| T-090 | M9 | Mock servers (Airtable, Meta) and Playwright harness | P0 | WP-D | todo | Mock tests pass | |
| T-091 | M9 | E2E: happy path, one spec per branch, validation, retry, duplicate, guards, Back and Forward | P0 | WP-D | todo | Real Playwright output | |
| T-092 | M9 | Failure injection: Airtable 429 and monthly limit, Meta 500 and timeout, webhook down | P0 | WP-D | todo | No lead lost; Airtable calls within budget | |
| T-093 | M9 | Privacy test: network capture and bundle grep | P0 | WP-D | todo | No third-party host when disabled; no answers or contact data toward the Meta mock | |
| T-094 | M9 | Security review, secret scan, dependency advisories reviewed | P0 | Lead | todo | Checklist signed | 13 npm advisories open |
| T-100 | M10 | `wrangler login`, create D1, apply remote migration | P0 | Lead + user | blocked | Needs the user's Cloudflare account | |
| T-101 | M10 | Secrets, deploy, cron | P0 | Lead + user | blocked | Same | |
| T-102 | M10 | Production smoke test | P0 | WP-D | blocked | After T-101 | |
| T-103 | M10 | Airtable base created and mirror switched on | P1 | User | blocked | Needs the user's Airtable account | |
| T-104 | M10 | Cost confirmation | P0 | Lead | blocked | After T-101 | |
| T-105 | M10 | Push to GitHub, CI green, tag | P1 | Lead + user | blocked | Needs the GitHub repo | |
| T-106 | M10 | User verifies the benefit-amount claim against SSA and signs off legal copy | P0 | User | blocked | `BENEFIT_CLAIM.verified` flipped only after the user's confirmation | |
