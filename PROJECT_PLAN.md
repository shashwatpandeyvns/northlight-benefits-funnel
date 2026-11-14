# PROJECT_PLAN

Status: M0, M1, M2 done (2026-11-14). Next: wave 1 implementation (M3-M8 in parallel). Owner: lead architect.
Graded task and deliverables: docs/ASSIGNMENT_BRIEF.md. Work packages for implementation agents: docs/IMPLEMENTATION_WAVES.md.

## 1. Scope

Rebuild the reference qualification funnel in React with the same questions, options, branching, validation, email and contact steps and data fields, under a neutral brand and a new visual design, on a lead pipeline that does not lose leads and costs nothing to run.

User decisions of 2026-11-14 (authoritative, recorded as D-021 to D-030 in DECISIONS.md):
1. Leads are mirrored to Airtable Free. D1 stays the source of truth. The sync batches 10 records per call and pauses on quota without burning retries. Admin CSV/JSON export from D1 stays.
2. All 22 questions, options, branching, validation, email/contact steps and data fields are identical to docs/reverse-engineering/REPORT.md. Only visual design and brand name differ. Reference defects are fixed. Attorney = Yes does not disqualify: the lead is kept, the answer stored, the lead flagged. The headline claim and the 8 named attorney firms are kept. The benefit-amount claim needs the user's verification against SSA.
3. No Meta account. Pixel and CAPI code is built disabled behind a flag and verified against a local mock only. Live verification is never claimed.
4. No TrustedForm or Jornaya. The consent record is stored in D1.
5. Sonnet agents implement in parallel with strict file ownership.

In scope
- React SPA (Vite, TypeScript, Tailwind): start screen with headline variants, 22 data-driven question screens, email step, contact step with consent disclosure, result screen, legal pages.
- Hono API on a Cloudflare Worker, same origin as the SPA.
- D1: leads, answers, consents, attribution, outbox, destination quota state, execution logs, first-party funnel events.
- Transactional outbox with cron retries, backoff, dead-letter, replay.
- Airtable Free mirror (contact, attribution, attorney flag; no answers).
- Meta Pixel + Conversions API, disabled, generic events only.
- Admin API: list, export, replay, erasure, retention, stats.
- Local verification of everything. Deployment waits for the user's Cloudflare login.

Out of scope
- The reference's brand, logo, look, call-center number and rep persona.
- GTM, GA4, Clarity, session replay, IP lookup services, third-party lead webhooks with embedded keys.
- Paid services, trials, self-hosted servers, n8n on the critical path.
- Admin UI, SMS or email sending, lead-buyer marketplace integration.

## 2. Repository layout (as built)

```
/                     package.json (npm workspaces), tsconfig.base.json, eslint.config.js, .env.example
shared/               @funnel/shared: flow data (22 questions), engine, content, validators, zod schemas, HTTP types  [FROZEN v1]
frontend/             @funnel/frontend: Vite + React + Tailwind SPA (skeleton)
backend/              @funnel/backend: Hono Worker, wrangler.toml (placeholder ids), db contract, stubs
  src/app.ts, index.ts, env.ts      composition root (lead)
  src/db/types.ts                   repository interfaces (frozen); db/d1/** implementation (WP-B)
  src/routes/                       leads.ts, events.ts, config.ts (WP-B); admin/** (WP-E)
  src/outbox/, src/integrations/    processor, Airtable, Meta, webhook (WP-C)
  src/jobs/                         retention (WP-E)
tests/                @funnel/tests: Playwright E2E + local mock servers (WP-D)
migrations/           D1 migrations
database/schema.sql   commented schema snapshot (kept identical by `npm run verify:schema`)
scripts/              verify-schema.mjs; admin/** CLI helpers (WP-E)
docs/                 specs, IMPLEMENTATION_WAVES.md, reverse-engineering/
tools/re/             reverse-engineering working files. Git-ignored: holds third-party code and a third-party key
```

## 3. Milestones

| ID | Milestone | Status | Acceptance criteria |
|----|-----------|--------|---------------------|
| M0 | Planning and architecture docs | done | Docs exist; decisions, assumptions, risks recorded |
| M1 | Reverse engineering, cost verification, requirements freeze | done | REPORT.md documents the 22 steps; COST_VERIFICATION resolves limits; REQUIREMENTS frozen on the user decisions |
| M2 | Repo scaffold, shared contract, schema | done | Workspaces install; typecheck, lint, unit tests, schema check, frontend build pass; `wrangler dev` serves SPA and `/api/health` locally. CI workflow written but not run (no GitHub push yet) |
| M3 | Data layer (WP-B) | todo | Repositories pass tests on local D1 |
| M4 | Lead intake API (WP-B) | todo | `POST /api/leads` meets API_SPEC |
| M5 | Funnel frontend (WP-A) | todo | All 22 screens, email, contact, result; awaited submit with retry |
| M6 | Outbox, cron, Airtable sync (WP-C) | todo | No loss under failure injection; Airtable quota rules proven against a mock |
| M7 | Meta Pixel + CAPI, disabled (WP-A, WP-C) | todo | Allowlist tests pass; zero requests when disabled; mock-only verification stated |
| M8 | Admin, export, retention (WP-E) | todo | Export from D1 works with Airtable off; replay, erasure, retention tested |
| M9 | E2E, failure injection, security and privacy review (WP-D, lead) | todo | TEST_STRATEGY exit criteria met with real output attached |
| M10 | Deploy and hand-over | blocked on user | Needs Cloudflare login, optional Airtable token, GitHub repo. Deliverables 1-5 of the brief |

Critical path: M2 -> (M3, M4, M5, M6, M7, M8 in parallel, wave 1) -> M9 -> M10.

## 4. Work packages

See docs/IMPLEMENTATION_WAVES.md for ownership, inputs, acceptance criteria and the frozen contract.

| Package | Scope | Milestones |
|---|---|---|
| WP-A | Frontend UI | M5, M7 (browser) |
| WP-B | Backend API + D1 | M3, M4 |
| WP-C | Outbox, cron, Airtable sync, Meta (disabled), webhook | M6, M7 (server) |
| WP-D | Playwright and cross-package tests, mock servers | M9 |
| WP-E | Admin, export, retention, README, runbook, submission docs | M8 |
| Lead | Contract, schema, composition root, integration, tracker | M2, M9, M10 |

## 5. Needed from the user

| Item | Needed for | Blocking? |
|------|-----------|-----------|
| Verify the "$4,152 / month" claim and footnote against the current SSA figure | Launch | Yes for launch (R-18). Code carries `BENEFIT_CLAIM.verified = false` |
| Confirm the 8 named firms may be listed | Launch | Kept by your decision; R-19 notes the trademark exposure |
| Legal sign-off on consent (TCPA / ESIGN) text, privacy policy, terms, "Not available to California residents" | Launch | Yes for launch. Text ships marked DRAFT |
| Cloudflare account + `wrangler login` | D1 create, deploy, cron | Yes for M10 |
| Airtable Free base + personal access token | Live mirror | No. Sync stays off; export from D1 works |
| GitHub account or token | Deliverable 2, CI | Yes for M10 |
| Brand name | UI copy | No. Placeholder "Northlight Benefits Guide" |
| Result-screen content (call number, wording) | WP-A step 6 | No. Default is a plain confirmation (A-27) |
| Meta Pixel ID + CAPI token | Live tracking | Skipped by your decision |

## 6. Definition of Done (project)

1. A visitor can complete any path through the 22 questions on mobile and desktop; the lead is in D1 with answers, consent evidence, attribution and the attorney flag.
2. The branching in production code is the tested `@funnel/shared` data, checked against every row of the REPORT.md table.
3. With Airtable, Meta, webhook and Turnstile failing or unconfigured, the lead is still stored and the visitor sees the result screen.
4. A failed submit is visible to the visitor and retryable; a retry never creates a second lead.
5. Airtable sync uses at most one API call per 10 leads, stops at the monthly budget or record cap without consuming retries, and resumes after the month rolls over. Proven against a local mock.
6. Meta payload tests prove only allowlisted keys are sent. Meta ships disabled. Docs say "verified against a local mock only".
7. Answers exist only in D1 `lead_answers` and in admin exports explicitly requested with answers.
8. Admin export, replay, erasure and retention work and are logged.
9. Typecheck, lint, unit, integration and E2E suites pass, with real output recorded in TASK_TRACKER.
10. Docs are current, and nothing is described as verified that was not run.
