# Benefits qualification funnel

Status (2026-11-14): built in parallel work packages and not yet integrated or end-to-end tested. Nothing is deployed. No live Airtable sync and no live Meta event has happened. The verification state is in "What is and is not verified" below and in `TASK_TRACKER.md`.

## What this is

A React rebuild of a 22-question Social Security disability qualification funnel under a neutral brand, with a lead pipeline built so that a lead is never lost. Qualification answers are sensitive and stay in D1.

## Architecture in ten lines

1. Cloudflare Worker (Hono) serves the SPA and `/api/*` from one origin.
2. `@funnel/shared` holds the funnel flow, validation, zod schemas and HTTP types used by both sides (frozen contract).
3. `POST /api/leads` validates, then writes lead, answers, consent evidence, attribution and outbox rows in one D1 batch.
4. Cloudflare D1 is the source of truth; the migration is in `migrations/`.
5. A transactional outbox delivers to destinations with backoff, dead-letter and replay.
6. Airtable Free is a one-way mirror: cron only, 10 records per call, upsert on `lead_id`, pauses at quota limits.
7. Meta Pixel and Conversions API are built disabled and checked against a local mock only.
8. An optional signed webhook sends contact data, never answers.
9. The admin API (`/api/admin/*`, bearer token) lists, exports, replays, pauses destinations, erases and reports stats.
10. A cron runs the outbox every 5 minutes and retention daily.

## Layout

| Path | Contents |
|---|---|
| `shared/` | `@funnel/shared`: flow data, validators, schemas, HTTP types. Frozen contract |
| `frontend/` | Vite + React + Tailwind SPA |
| `backend/` | Hono Worker, `wrangler.toml`, repositories, outbox, admin API (`src/routes/admin`), retention (`src/jobs`) |
| `scripts/admin/` | `export.mjs`, `replay.mjs`, `stats.mjs`: call the admin API using `ADMIN_BASE_URL` and `ADMIN_TOKEN` |
| `tests/` | Playwright E2E and local mock servers |
| `migrations/`, `database/schema.sql` | D1 schema |
| `docs/` | Specs and operations: `API_SPEC.md`, `RUNBOOK.md`, `AIRTABLE_SETUP.md`, `SUBMISSION_NOTE.md`, `LOOM_SCRIPT.md`, `IMPLEMENTATION_WAVES.md` |

## Requirements

Node 22.5 or newer (developed on 24.19), npm 11. No global tools. Wrangler is a dev dependency. No Cloudflare, Airtable or Meta account is needed for local work.

## Commands

```
npm install
npm run typecheck
npm run lint
npm test                 # unit and API tests (shared, backend)
npm run verify:schema    # loads migrations and schema.sql into SQLite and compares them
npm run build            # builds frontend/dist
```

Local run:

```
npm run build
npm run db:migrate:local -w backend
npm run dev:api          # http://127.0.0.1:8787  (SPA + /api)
npm run dev:web          # optional: Vite dev server on 5173, proxies /api to 8787
```

Local secrets go in `backend/.dev.vars` (see `.env.example`). Never commit them. Without `ADMIN_TOKEN` the admin API answers 401 to everything.

Admin scripts (local base URL, token from the environment, never printed):

```
ADMIN_BASE_URL=http://127.0.0.1:8787 ADMIN_TOKEN=... node scripts/admin/stats.mjs
ADMIN_BASE_URL=... ADMIN_TOKEN=... node scripts/admin/export.mjs --include-answers --out leads.csv
ADMIN_BASE_URL=... ADMIN_TOKEN=... node scripts/admin/replay.mjs --bulk --status dead --process
```

Operations: `docs/RUNBOOK.md`. Airtable base setup: `docs/AIRTABLE_SETUP.md`.

## What is and is not verified

Verified locally by the WP-E work package (2026-11-14): admin API and retention unit tests (30 tests, against an in-memory fake of the repositories), lint of the files it owns. Other packages' results are recorded in their hand-off notes and in `TASK_TRACKER.md`.

Not verified: any deployment to Cloudflare; any call to real Airtable or Meta (everything was built against local mocks, and Airtable upsert and 429 behavior are marked UNVERIFIED); end-to-end browser runs; admin routes against a real D1 (only the fake); legal review of consent, privacy and terms text.

## Open items for the owner

- Verify the "$4,152 every month" benefit claim against SSA before launch. It is copied from the reference and flagged unverified in code.
- Legal review of the consent text, privacy policy and terms.
- Cloudflare login for deployment; Airtable base and token for the mirror.
- Meta is skipped by decision: no account, no live test events. Match quality is low by design (health-data policy, generic events only).

## Documents

`PROJECT_PLAN.md`, `TASK_TRACKER.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `ASSUMPTIONS.md`, `RISK_REGISTER.md`, `CHANGELOG.md`, and under `docs/`: `ASSIGNMENT_BRIEF.md`, `IMPLEMENTATION_WAVES.md`, `API_SPEC.md`, `META_TRACKING_PLAN.md`, `META_POLICY.md`, `SECURITY_PRIVACY.md`, `TEST_STRATEGY.md`, `COST_VERIFICATION.md`, `RUNBOOK.md`, `AIRTABLE_SETUP.md`, `SUBMISSION_NOTE.md`, `LOOM_SCRIPT.md`, `reverse-engineering/REPORT.md`.
