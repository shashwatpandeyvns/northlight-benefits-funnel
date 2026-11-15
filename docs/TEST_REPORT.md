# TEST_REPORT

Date 2026-11-14. Raw detail: tests/RESULTS.md. Everything here was actually run; "not run" lists what was not.

## Automated, local
| Suite | Result |
|---|---|
| Typecheck, lint, schema verification (26 checks), production build | pass |
| Unit/component: shared 267, frontend 39, backend 157 (real local D1 for TC-L1 to L15), test mocks 25 | all pass (488) |
| Playwright E2E (desktop + mobile Chromium + meta-enabled project, mocks for Airtable/Meta) | 265/265 |
| Failure injection (Meta 500/timeout, Airtable 429 and monthly limit, webhook down, budget, no lead lost, resume) | 7/7 after fixing D-2 |

## Live (https://shashwat-funnel.funnel-backend.workers.dev)
- Health, funnel page, admin auth (401/200), one desktop Chromium submission of synthetic leads stored in remote D1 and then erased.
- Mobile Chromium viewport: navigation, validation and axe accessibility specs, 48 passed against the live URL.

## Defects found and fixed
- D-1: entry module exported a constant, workerd refused to start and deploy would have failed.
- D-2: admin resume of Airtable did not make deferred outbox rows due.
- Reference defect reproduced and fixed in the rebuild: phone `25550100100` loses its first digit in the reference; here it is rejected with all digits kept visible.

## Not run
Real cron firing, Firefox and WebKit, Lighthouse, load test, Facebook/Instagram in-app browsers, retention and erasure end to end, webhook success path and signature check, Airtable 5xx and record-cap modes, any live Airtable or Meta call, the security checklist, mobile device (real phone).
Known gap: `tests/tsconfig.json` does not include `failure/`, so root typecheck does not cover the failure spec (it was type-checked ad hoc).

## Pen-test pass against the live deployment (2026-11-15, own system, synthetic data)
Probed: missing/invalid idempotency key, malformed JSON, unknown keys, 1.5 MB body (413), wrong version, impossible answer path, too-fast fill and honeypot (403), invalid email/phone (422), admin without/with wrong token or token in query (401), method tampering, path traversal, CORS preflight from a foreign origin (no allow-origin), burst rate limit (429 after 10/hour).
Found and fixed:
- Names such as `<script>alert(1)</script>` and SQL text were accepted and stored. Not exploitable in the app (bound parameters, React escaping) but a risk for CSV/Airtable formula injection and partner webhooks. Fixed: names are letters, spaces, hyphens, apostrophes and periods only (`shared/src/validation/name.ts`, new tests). This is stricter than the reference funnel.
- No security headers on the site. Fixed: `frontend/public/_headers` (CSP allowing only self and the Meta Pixel hosts, nosniff, frame deny, referrer policy, HSTS, permissions policy). Loaded the live page in Chromium: no CSP violations.
Not verified: idempotent replay (the run was already rate limited, 429); Meta Pixel under the CSP while Meta is enabled; `/api/*` responses do not carry the same headers.
Demo data: 8 synthetic leads (example.com, 555 numbers) were left in D1 and the Airtable base on purpose; the two payload-name leads were erased.
