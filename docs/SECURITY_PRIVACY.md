# SECURITY_PRIVACY

Not legal advice. Legal copy and retention periods need the user's/legal sign-off (OQ-4, OQ-5).

## 0. Update 2026-11-14 (user decisions; overrides conflicting text below)

- S1 data is now concrete: the answers to the 22 questions (benefits received, work history, assets, medical care, application and appeal status, attorney firm, gender, age range, marital status) plus the start answer. Stored only in D1 `lead_answers`. They do not go to the webhook any more (`WEBHOOK_INCLUDE_ANSWERS` is removed), not to Airtable, not to Meta, not to logs. They leave D1 only through an admin export requested with `include_answers=1`.
- `leads.attorney_represented` is an answer-derived flag. It is mirrored to Airtable and included in the webhook (user asked for flagged leads). Nothing else derived from answers leaves D1.
- S2 has no postal code (the funnel does not collect it).
- New processor: Airtable (S2 contact data, attribution, consent version and time, attorney flag), only when the mirror is enabled.
- Rule 3 is replaced: answers, start answer, variant, attribution and the idempotency key may be kept in `sessionStorage` until submit succeeds (D-027). Email, names and phone are kept in memory only. Still nothing in `localStorage`, cookies, URL or title.
- Meta: to be built disabled and checked against a local mock only (D-023); not built yet. With it disabled there are no third-party scripts at all apart from optional Turnstile.
- Consent: one disclosure next to the submit button (`contact_tcpa`), as in the reference, with the button name corrected. No TrustedForm or Jornaya; the D1 `consents` row is the only evidence (D-024). Text is a draft and not legally reviewed.
- Content kept from the reference by user decision and NOT verified by anyone on this project: the "$4,152 every month" claim, the "You're Pre-Qualified" heading, "*Not available to California residents", the 8 firm names (R-18, R-19).
- Reference defects that must not come back: third-party webhook with a key in the client bundle, GTM, Clarity, IP lookup service, URL-controlled phone number on the result screen, QA hooks, debug logging of form data.
- `tools/re/` contains third-party code and a third-party key. It is git-ignored and must never be committed (R-25).

## 1. Data classification

| Class | Data | Stored in | May leave our system to |
|-------|------|-----------|-------------------------|
| S1 Sensitive | Qualification answers (age band, health/disability/work-related), qualification status | `lead_answers`, `leads.qualification_status` | Lead webhook only, and answers only if `WEBHOOK_INCLUDE_ANSWERS=true`. Never Meta, never logs. |
| S2 Contact PII | Name, email, phone, postal code | `leads` | Lead webhook; admin export. Never Meta (raw or hashed), never logs. |
| S3 Consent evidence | Consent text/version, timestamp, IP, UA | `consents` | Admin export on request |
| S4 Pseudonymous | `ip_hash`, `dedupe_key`, `_fbp`, `_fbc`, click ids, session id, user agent | `leads`, `attribution`, `funnel_events` | Meta: only `fbp`, `fbc`, UA (IP only if flag on) |
| S5 Operational | Outbox state, execution logs, funnel event names | `outbox`, `execution_logs`, `funnel_events` | - |

Processors: Cloudflare (hosting, D1, Turnstile). Optional: Meta (S4 subset), the configured webhook receiver.

## 2. Privacy rules (binding on all implementation agents)

1. Never send S1 or S2 to Meta, in any form, including hashes, URLs, titles, event names or parameters. See docs/META_TRACKING_PLAN.md.
2. Never write S1/S2/S3 to `console.log`, `execution_logs`, `outbox.last_error`, or error responses. Log ids and codes only. Error text from third parties is truncated and passed through a scrubber (emails, phone-like digit runs).
3. Answers exist in the browser only in memory. No localStorage/sessionStorage/cookies/URL/title.
4. No third-party scripts other than the optional Meta Pixel and Turnstile. No session replay, no GTM.
5. Persist before integrating; integrations read the minimum columns they need.
6. Responses must not reveal whether a contact already exists.
7. Test fixtures use synthetic data only (`example.com`, 555 numbers).

## 3. Threat model and controls

| Threat | Control |
|--------|---------|
| Injection (SQL) | D1 prepared statements with bound parameters only; no string-built SQL; lint rule/grep check in CI. |
| XSS | React escaping; no `dangerouslySetInnerHTML`; strict CSP (below); admin output is JSON/CSV only. |
| CSV/formula injection in exports | Prefix `'` to cells starting with `= + - @`, tab, CR. |
| Spam/bot submissions | Honeypot, minimum fill time, Turnstile (fail-open on verifier outage, D-015), per-IP-hash rate limit (counted from `leads`/recent requests), 16 KB body cap, strict schemas. |
| Replay / double submit | Idempotency key + request hash; dedupe key. |
| Enumeration of contacts | Uniform 200 response for new/replay/duplicate. |
| Admin compromise | 32+ byte random `ADMIN_TOKEN` as Worker secret; constant-time comparison; `no-store`; every admin action logged; rotation documented; token never in repo, SPA bundle or URLs. Optional extra layer: Cloudflare Access (free-tier terms TO VERIFY, see docs/COST_VERIFICATION.md). |
| Brute force on admin | Rate limit on 401s per IP hash; uniform error. |
| Webhook spoofing/tampering | HMAC-SHA256 signature with timestamp; HTTPS-only destination; 5-minute tolerance on receiver. |
| SSRF via webhook URL | URL comes only from Worker config, never from request input; must be `https:`. |
| Secret leakage | Secrets via `wrangler secret put`; `.dev.vars` git-ignored; secret scan in CI (T-092); frontend receives only public values (Pixel ID, Turnstile site key). |
| Dependency risk | Lockfile committed; `npm audit` in CI; minimal dependencies (hono, zod, react, a phone-number library). |
| Data exposure via D1 console/API | Access limited to the user's Cloudflare account; enable 2FA (runbook item). |
| Clickjacking / MIME sniffing | `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`. |
| CSRF | Public endpoints are unauthenticated JSON with no cookies; admin uses bearer header, not cookies. |
| Cross-origin abuse of `/api/leads` | No CORS headers; `Content-Type: application/json` required (forces preflight, which is not answered). |
| Oversized/slow processing | Body cap, batch sizes, timeouts on all outbound `fetch` (10 s). |

### Response headers (all responses)

```
Content-Security-Policy: default-src 'self'; script-src 'self' https://connect.facebook.net https://challenges.cloudflare.com;
  connect-src 'self' https://www.facebook.com; img-src 'self' data: https://www.facebook.com;
  frame-src https://challenges.cloudflare.com; style-src 'self'; font-src 'self';
  base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'
Referrer-Policy: strict-origin
X-Content-Type-Options: nosniff
Permissions-Policy: geolocation=(), camera=(), microphone=(), payment=()
Strict-Transport-Security: max-age=31536000; includeSubDomains
```
Facebook/Turnstile sources are emitted only when the corresponding feature is enabled. Fonts are self-hosted or system fonts. Exact third-party hosts required by the Pixel are confirmed during T-071 and the CSP is tightened to what is observed.

## 4. Consent

- Consent text lives in a versioned registry in `packages/shared`; the UI renders from it and the server stores the exact text, its SHA-256, version, timestamp, IP, UA and page URL (`consents`).
- Required consents (provisional): `contact_tcpa` (agreement to be contacted by phone/SMS/email, including by automated means), `privacy_policy` acknowledgment. Wording is DRAFT until approved (OQ-5).
- Submissions without all required consents are rejected (422) and nothing is stored.
- Changing consent wording requires a new `text_version`; old versions remain in the registry so historical records stay verifiable.
- Optional tracking consent gate (`META_REQUIRE_CONSENT`) is built but off by default (OQ-9).

## 5. Retention and deletion

Defaults (ASSUMPTION A-10, configurable):

| Data | Window | Action at expiry |
|------|--------|------------------|
| `lead_answers` | `RETENTION_DAYS` (90) | delete rows |
| `leads` contact fields | `RETENTION_DAYS` (90) | set contact columns NULL, `dedupe_key='purged:'||id`, `ip_hash=NULL`, `anonymized_at=now` |
| `consents`, `attribution` | `RETENTION_DAYS` (90); consent evidence may need longer (OQ-4) | delete rows |
| `outbox` delivered/cancelled/dead | `LOG_RETENTION_DAYS` (30) | delete rows (dead rows only after 30 days in `dead`) |
| `execution_logs`, `funnel_events` | `LOG_RETENTION_DAYS` (30) | delete rows |

- Retention job runs daily from the cron handler, in bounded batches, supports dry run, logs counts (no PII).
- Erasure on request: `DELETE /api/admin/leads/:id` hard-deletes the lead and all children via cascade; logs keep only ids.
- Backups: none taken by us. D1 point-in-time recovery behavior and its retention on the free plan: TO VERIFY (see docs/COST_VERIFICATION.md); disclose in the privacy policy if restorable copies outlive deletion.
- Exports are the operator's responsibility once downloaded (runbook: store encrypted, delete after use).

## 6. Legal and content guardrails

- Original neutral brand; no use of the reference's name, marks or copy.
- No benefit-amount claims, no guarantees of approval, no implication of government affiliation. Visible disclaimer on every screen footer.
- Privacy policy must state: what is collected, purpose, who receives it (lead recipient, Cloudflare, optionally Meta with generic events), retention, how to request deletion, contact address.
- Regimes that may apply to US health-adjacent lead generation (to be assessed by the user/legal, not determined here): TCPA and state telemarketing rules, state consumer-health-data laws, state privacy laws, FTC rules on deceptive advertising.

## 7. Security checklist (gate for M9)

- [ ] No secrets in repo, bundle, or logs (automated scan).
- [ ] All SQL parameterized.
- [ ] CSP and headers present on HTML and API responses.
- [ ] Admin endpoints reject missing/invalid tokens; actions logged.
- [ ] Rate limit and body cap verified.
- [ ] Meta payload allowlist tests green; network-capture privacy test green.
- [ ] Logs inspected after E2E run: no S1/S2/S3 values.
- [ ] Erasure and retention tests green.
- [ ] `npm audit` shows no high/critical in production dependencies.
- [ ] Cloudflare account 2FA enabled (user confirmation).
