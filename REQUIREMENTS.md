# REQUIREMENTS

Status: FROZEN 2026-11-14 on the user decisions (DECISIONS D-021 to D-030) and docs/reverse-engineering/REPORT.md. Changes go through the lead architect and are recorded in CHANGELOG.md.
The executable form of FR-F is `@funnel/shared` (`shared/src`). Where prose and that package differ, the package and its tests win.

## Functional

### Funnel (FR-F)
- FR-F1 Start screen: headline, description with the benefit claim, prompt, an age question with YES / NO, disclaimer, footnote with the SSA link. Both answers lead to the first question. Wording as in the reference with the brand replaced.
- FR-F2 The 22 question screens, their ids, wording, options, option order and routing are identical to the reference (REPORT.md table). Two typo fixes only: "How long have you been waiting?" and "Non-Binary".
- FR-F3 Routing is data in `shared/src/flow/questions.ts`. One rule depends on an earlier answer: question 6 "Yes" leads to `conditionstart` only when question 2 was "Not working".
- FR-F4 There is no disqualification path. Every path ends at the email step. Paths are 9 to 19 questions long.
- FR-F5 Attorney = Yes is not a rejection. The visitor continues to the firm question (8 named firms plus "Other / None of the above") and on through the flow. The lead is stored with `attorney_represented = 1`.
- FR-F6 One question per screen; selecting an option auto-advances after 260 ms; browser Back and Forward work; a visible Back control exists (improvement); progress indicator follows the reference percentages.
- FR-F7 Email step: one field. Empty gives "This is a required field"; malformed gives "Please enter a valid email address". Rule: trimmed, one `@`, a dot in the domain, no whitespace. The same rule runs on the server.
- FR-F8 Contact step: first name, last name, mobile number. Empty fields give "Required". Phone must be 10 digits, or 11 starting with 1; otherwise "Enter a valid phone number". The field formats as `(555) 010-0100`. No other contact fields (no postal code).
- FR-F9 Defect fix: phone input never loses digits. `25550100100` and 12-digit input are rejected, not truncated.
- FR-F10 Consent: a disclosure next to the submit button, naming that button. Text is versioned in the shared registry and stored with the lead. No checkbox (as in the reference). No TrustedForm or Jornaya.
- FR-F11 Submit is awaited. The result screen appears only after HTTP 200. Failures show an error with a Retry control; retries reuse one idempotency key (defect fix: the reference failed silently).
- FR-F12 Result screen: short progress animation, then a confirmation. No URL-controlled phone number, rep name, amount or timer (defect fix).
- FR-F13 Headline variants selected by `?p=<id>`: the reference's disability variants only (ids 12, 22-30, 32). `?f=<age>` overrides the age in the default question (18-99). Free-text overrides (`ps_variable1/2`) are not supported (A-28).
- FR-F14 Answers, start answer, variant, attribution and the idempotency key may be kept in `sessionStorage` so a refresh does not lose progress. Email, names and phone stay in memory. Nothing in the URL, page title, `localStorage` or cookies.
- FR-F15 Direct access to a later step without the preceding state redirects to the start.
- FR-F16 Legal pages: Privacy Policy, Terms. Marked DRAFT until legal review.
- FR-F17 Removed reference behavior: GTM, Clarity, IP lookup, the third-party webhook with an embedded key, QA hooks (`test_client`), debug logging, car-accident and test headline variants.

### Lead intake (FR-L)
- FR-L1 `POST /api/leads` validates with the shared schema, including that the answers form one complete walk of the flow.
- FR-L2 Lead, answers, consent, attribution and outbox rows are committed in one transaction before any integration runs.
- FR-L3 Idempotency: same key and body returns the original result; same key and a different body returns 409.
- FR-L4 Dedupe: same normalized email and phone in the funnel creates no second lead and no new outbound events.
- FR-L5 The server derives the attorney flag from the answers. It does not trust any client flag. `qualification_status` stays `unknown` (no rule exists).
- FR-L6 Consent evidence stored in D1: type, version, full text, SHA-256, timestamp, IP, user agent, page URL.
- FR-L7 Attribution stored: UTM parameters, click ids, `_fbp` / `_fbc`, landing URL, referrer.
- FR-L8 Responses do not reveal whether a contact already exists.
- FR-L9 Answers are stored only in D1 `lead_answers`.

### Outbox and integrations (FR-O)
- FR-O1 One outbox row per destination, event type and lead.
- FR-O2 Meta and webhook: immediate attempt after commit plus scheduled retries. Airtable: scheduled only, so rows can be batched.
- FR-O3 Exponential backoff with jitter and cap; configurable maximum attempts; then dead-letter.
- FR-O4 Leases prevent double processing; expired leases are reclaimed.
- FR-O5 Every attempt, cron run and admin action writes an `execution_logs` row without PII.
- FR-O6 Destinations: `airtable_sync`, `meta_capi`, `webhook`. Unconfigured destinations create no rows.
- FR-O7 Airtable mirror: up to 10 records per API call, at most one call per cron run, upsert keyed on `lead_id`. Fields limited to `AIRTABLE_FIELDS` (contact, attribution, attorney flag, consent version and time). No answers.
- FR-O8 Airtable limits: a monthly call budget (default 900 of 1,000) and a record cap (default 950 of 1,000) are tracked in D1. At the budget, on a monthly-limit 429, or after three consecutive 429s the destination pauses until the next UTC month. A rate-limit 429 pauses for 60 s. At the record cap it pauses until an operator resumes it. While paused no call is made and no attempt is consumed.
- FR-O9 Webhook is HMAC-signed with a timestamp and a stable event id.

### Tracking (FR-T)
- FR-T1 Meta code exists for `PageView` and `Lead` only and ships disabled (`META_ENABLED=false`).
- FR-T2 Browser and server `Lead` share one `event_id`.
- FR-T3 No answers, flags, contact data (raw or hashed), variant names or UTM values are sent to Meta.
- FR-T4 With Meta disabled the app makes no request to any Meta host. The funnel behaves the same when tracking is on, off or blocked.
- FR-T5 Meta is verified against a local mock only. No document may state or imply live verification.
- FR-T6 First-party funnel events in D1, without answer values.

### Admin and operations (FR-A)
- FR-A1 Authenticated list and detail of leads.
- FR-A2 CSV and JSON export from D1 for a date range; answers only on request; works with Airtable off or paused.
- FR-A3 Outbox list, replay of one or many rows, manual processing run, destination pause and resume.
- FR-A4 Erasure: hard delete in D1 and removal of the Airtable record.
- FR-A5 Retention job with dry run.
- FR-A6 Stats: leads per day, outbox depth, dead count, Airtable calls used and records synced, funnel step counts by variant.

## Non-functional

| ID | Requirement |
|----|-------------|
| NFR-1 Cost | $0 recurring. Cloudflare free plan, Airtable Free, GitHub free. Limits in docs/COST_VERIFICATION.md. |
| NFR-2 Durability | No accepted lead is lost because an integration failed. Accepted = HTTP 200 from `/api/leads`. |
| NFR-3 Delivery | At-least-once per destination; duplicates suppressed by event id (Meta, webhook) or upsert key (Airtable). |
| NFR-4 Privacy | Answers are sensitive health and benefit data: D1 only, never logged, never sent to ad platforms or Airtable. No session replay, no third-party analytics. |
| NFR-5 Security | Input validation, strict CSP, admin auth, secrets only as Worker secrets, signed webhooks, rate limiting, bot checks. No secret or third-party key in the client bundle. |
| NFR-6 Performance | Mobile Lighthouse performance >= 90 (target); JS at most 150 kB gzip. |
| NFR-7 Accessibility | WCAG 2.1 AA: keyboard, focus management on step change, labels, contrast, 44 px touch targets. |
| NFR-8 Compatibility | Last 2 versions of Chrome, Safari (iOS), Firefox, Edge. |
| NFR-9 Testability | Unit, integration, E2E and failure injection automated. Branch table tested against every row of REPORT.md. |
| NFR-10 Operability | Runbook; replay and export without database console access. |
| NFR-11 Retention | Defaults: leads, answers, consents 90 days; logs and events 30 days (A-10, needs the user's decision). |
| NFR-12 Honesty | Docs and tracker state only what was run. Unverified items are labelled. |
| NFR-13 Brand | Neutral brand name and original visual design. No reference logo, colors, call number or rep persona. |

## Flagged for the user (not blocking implementation)
- The "$4,152 every month" claim and the "You're Pre-Qualified" heading are kept from the reference and are unverified (R-18).
- The 8 firm names are third-party marks (R-19).
- Consent, privacy and terms text is a draft (OQ-5).
