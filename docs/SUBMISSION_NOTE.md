# Submission note (one page)

Updated 2026-11-15. Live: https://shashwat-funnel.funnel-backend.workers.dev (Cloudflare Workers free tier, `docs/DEPLOYMENT.md`). Try a headline variant with `?p=<id>`, for example `/?p=12`. Loom: [LOOM LINK TO BE ADDED]. Repository: [REPOSITORY LINK TO BE ADDED].

Status in one line: deployed; Airtable sync verified live; Meta Pixel and CAPI implemented and tested against a local mock only, NOT verified live (pending token); n8n not used (Worker outbox plus cron instead).

## What was built

A React funnel rebuilt from a 22-question disability-benefits qualification flow, under a neutral brand, captured into a lead pipeline on Cloudflare Workers and D1 (Hono API, same-origin SPA). A lead is written once, in one batch, with its answers, consent evidence, attribution and outbox rows. Everything outbound is delivered from a transactional outbox with retries and a dead-letter state, so a failing Airtable, Meta or webhook never loses a lead and never blocks the form. The admin API shows state and lets an operator export, replay, pause, resume and erase.

## Assumptions

- The reference funnel was used as a behavior reference only. Its brand, look and defects (third-party webhook with a client-side key, GTM, Clarity, IP lookup, URL-controlled phone number, debug logging) were not carried over.
- Benefit claim text, consent text, privacy and terms copy are drafts. The "$4,152 every month" claim is unverified and no legal review has happened.
- Airtable Free is a mirror, not the database: 1,000 calls per month and 1,000 records per base (checked 2026-11-14 in `docs/COST_VERIFICATION.md`). D1 is the source of truth.

## Trade-offs

- n8n was not used (assumption: the brief's automation layer is satisfied by the Worker's transactional outbox plus Cron Triggers). n8n Cloud has no permanent free tier and self-hosting needs an always-on host. A native outbox with cron retries gives the same routing with no extra single point of failure. The webhook contract (`docs/API_SPEC.md` section 5) lets an n8n workflow consume leads later.
- Airtable sync is batched (10 records per call, cron only), quota-aware and pauses instead of failing when a limit is near. Lag of a few minutes is accepted.
- Qualification answers are sensitive and stay in D1. They are not sent to Airtable, the webhook, Meta or logs. They leave only through the authenticated admin export. `attorney_represented` is the one answer-derived flag mirrored, because flagged leads were requested.
- Retries are at-least-once; receivers dedupe on event id (Meta), `X-Event-Id` (webhook) or `lead_id` (Airtable upsert).

## Meta tracking: what is and is not verified

Pixel and Conversions API code is built but ships disabled. Meta was verified against a local mock only; no Meta account was used and no live event, Test Events view or match-quality score exists. Match quality is low by design: this is a health and benefits funnel, Meta's Business Tools terms restrict health and financial data (`docs/META_POLICY.md`), so only generic `PageView` and `Lead` events are sent, with no answers, no contact data and no hashed identifiers; only `fbp`, `fbc` and user agent (IP only if a flag is on). Both browser and server events share one `event_id` so deduplication works. Tracking stays off until consent. This trades matching strength for compliance and is stated openly.

## Extras

Idempotency keys and duplicate-contact handling; honeypot, fill-time and rate limit with optional Turnstile; admin API with stats, export with formula-injection protection, replay, destination pause and resume, erasure that deletes the Airtable record first; retention job; local mock servers for Airtable and Meta; Playwright specs written against the contract.

## Not verified

No live Meta event (pending a token; mock-only). Airtable 429 and monthly-limit handling were tested against a local mock only. Mobile and in-app browsers were not tested on the live site. Unit, API, integration and Playwright tests run locally against fakes and mocks (`tests/RESULTS.md`).
