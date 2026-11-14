# CHANGELOG

Format follows Keep a Changelog. Versions follow SemVer once code ships. Nothing has been deployed or pushed. `git init` was run; nothing is committed.

## [Unreleased]

### 2026-11-14 M2: scaffold, shared contract, schema (lead architect)

Added
- npm workspaces: `shared/`, `frontend/`, `backend/`, `tests/`; root `package.json`, `tsconfig.base.json`, `eslint.config.js`, `.gitignore`, `.env.example`, `README.md`, `.github/workflows/ci.yml` (workflow never run).
- `shared/` (`@funnel/shared`, contract v1): the 22 reference questions as data with routing rules; flow engine (`resolveNext`, `validateAnswerPath`, `progressPercent`, `deriveLeadFlags`, `toReferenceFields`); start screen, 11 headline variants, email and contact copy, consent registry; phone, email and name normalizers; zod schemas for the lead payload and funnel events; HTTP types; Airtable and Meta allowlists.
- `shared/test/`: 267 Vitest tests. `flow.report.test.ts` parses the question table in docs/reverse-engineering/REPORT.md and checks every one of its 22 rows (id, order, option count, next targets) against the flow data. `flow.branching.test.ts` asserts the next step of every option of every question by label, the question-6 context rule, graph properties (all reachable, forward-only, every path ends at email, 9 to 19 questions) and the journey observed on the reference.
- `frontend/`: Vite + React + Tailwind skeleton with a placeholder page.
- `backend/`: Hono Worker skeleton with `GET /api/health`, `wrangler.toml` with placeholder ids and no secrets, frozen repository interfaces (`src/db/types.ts`), stubs for routes, outbox processor and retention job, 3 skeleton tests.
- `tests/`: Playwright config skeleton. No specs.
- `scripts/verify-schema.mjs` and `npm run verify:schema`.
- docs/IMPLEMENTATION_WAVES.md: five work packages with file ownership, inputs, acceptance criteria and the frozen contract.

Changed
- `database/schema.sql`, `migrations/0001_init.sql`: `leads.postal_code` removed; `leads.attorney_represented` and `leads.age_gate_threshold` added; `outbox.destination` accepts `airtable_sync`; `outbox.external_ref` added; new table `destination_state` (monthly call counter, record counter, pause); `execution_logs.outcome` accepts `paused`; `funnel_events.name` list updated (`email_view`, `result_view` added, `disqualified_view` removed). The migration is generated from the snapshot.
- Planning docs brought in line with the user decisions of 2026-11-14 (D-021 to D-030) and the real 22-step flow: PROJECT_PLAN, TASK_TRACKER, REQUIREMENTS (frozen), DECISIONS, ASSUMPTIONS, RISK_REGISTER (R-18 to R-27), ARCHITECTURE (section 4a Airtable mirror), docs/API_SPEC, docs/META_TRACKING_PLAN, docs/SECURITY_PRIVACY (section 0), docs/TEST_STRATEGY (section 0), REPORT.md (lead note).

Fixed (reference defects, in the shared contract; UI and API work is still to come)
- Phone: wrong-length input is rejected instead of losing digits (`25550100100`, 12-digit input).
- Consent text names the actual submit button.
- Typos: "How long have you been waiting?", "Non-Binary".
- Dropped from content: car-accident, test and third-party-brand headline variants; free-text URL overrides.

Verified on 2026-11-14 (local machine, Node 24.19)
- `npm run typecheck`, `npm run lint`: pass.
- `npm test`: shared 267 passed, backend 3 passed.
- `npm run verify:schema`: 26 of 26 checks. Both SQL files load in SQLite (`node:sqlite`) and define identical objects.
- `npm run build`: frontend builds (71.67 kB gzip JS).
- `wrangler d1 migrations apply DB --local` and `wrangler dev --local`: migration applied to a local database; `/api/health` 200, SPA served, SPA fallback and API 404 envelope work.

Not verified
- Anything on Cloudflare, Airtable or Meta. GitHub Actions. Playwright. D1 behavior through the Workers test pool. The lead API, outbox, Airtable sync, Meta code, admin API and the funnel UI do not exist yet.
- The "$4,152 every month" claim, the firm list and all legal copy.

Known
- npm reported 13 advisories (7 moderate, 6 high) in dev dependencies; not reviewed (T-094).

### 2026-11-14 integration, test and first deploy
- Merged wave-1 packages; added env vars (`PUBLIC_ORIGIN`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW_SEC`, `FUNNEL_EVENTS_ENABLED`), `test` scripts for frontend and tests.
- Fixed D-1 (`backend/src/index.ts` no longer exports `RETENTION_CRON`; workerd rejected it) and D-2 (`destinationState.resume` now also makes deferred pending outbox rows due, D1 and fake).
- E2E 265/265 and failure-injection 7/7 locally; results in tests/RESULTS.md.
- Deployed Worker `shashwat-funnel` and D1 to Cloudflare Free; docs/DEPLOYMENT.md. `.secrets/` added to .gitignore.

### 2026-11-14 M1: reverse engineering and cost verification (other agents)
- docs/reverse-engineering/REPORT.md with screenshots; docs/COST_VERIFICATION.md incl. Airtable Free limits; docs/META_POLICY.md; docs/ASSIGNMENT_BRIEF.md.

### 2026-11-14 M0: planning baseline
- PROJECT_PLAN.md, TASK_TRACKER.md, ARCHITECTURE.md, REQUIREMENTS.md, DECISIONS.md (D-001 to D-020), ASSUMPTIONS.md (A-01 to A-23), RISK_REGISTER.md (R-01 to R-17).
- docs/API_SPEC.md, docs/META_TRACKING_PLAN.md, docs/SECURITY_PRIVACY.md, docs/TEST_STRATEGY.md.
- database/schema.sql and migrations/0001_init.sql (first version).
