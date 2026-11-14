# ASSUMPTIONS

Anything not directly observed or verified is listed here. Status: `open` (unverified), `confirmed`, `rejected`, `accepted` (cannot verify; consciously kept), `decided` (settled by the user). Reviewed 2026-11-14 against docs/reverse-engineering/REPORT.md, docs/COST_VERIFICATION.md and the user decisions (DECISIONS D-021 to D-030).

## Reference behavior and funnel content

| ID | Assumption | Evidence / impact | Status |
|----|------------|-------------------|--------|
| A-01 | After the age gate the reference asks about 3-6 questions. | Wrong. It has 22 question screens with branching; paths are 9 to 19 questions (REPORT.md, raw capture, reference router). | rejected |
| A-02 | A disqualifying answer leads to an end screen. | Wrong. No disqualification path exists; every route reaches the email step. User: attorney = yes is flagged, not rejected. | rejected |
| A-03 | Contact step collects first name, last name, email, phone, ZIP. | Email is its own step; contact step has first name, last name, phone. No ZIP. | rejected |
| A-04 | The reference submits to a backend we cannot see. | `POST /api/lead` plus a third-party automation webhook with a key in the client bundle. Response of `/api/lead` not observed. Not replicated. | confirmed |
| A-05 | Headline variants are chosen by URL parameter. | `?p=<id>`; no randomization seen. We support `?p=` only, no random assignment. | confirmed |
| A-06 | The reference uses a Meta Pixel. | No `fbq` in the bundle; `_fbp`/`_fbc` are read. A Pixel may be injected through GTM, which was blocked. | open |
| A-07 | US visitors, English only. | Phone rule is US; "Not available to California residents" appears on the email step. | accepted |
| A-08 | Disclaimers needed: not a government agency, not a law firm, no guarantee. | Reference disclaimer text is reused with the brand replaced. Needs legal review. | open |

## Product and policy

| ID | Assumption | Impact if wrong | Status |
|----|------------|-----------------|--------|
| A-09 | Email + phone together are the hard dedupe key. | Dedupe key definition. | open |
| A-10 | Retention: leads, answers, consents 90 days; logs and events 30 days. | Config values. Consent evidence may need to be kept longer (OQ-4). | open |
| A-11 | One operator; bearer-token admin API is enough. | Would need accounts. | open |
| A-12 | Volume is low (tens of leads per day). Above about 33 leads per day the Airtable base (1,000 records) fills within a month. | Mirror pauses at the record cap; D1 and export are unaffected. | open |
| A-13 | Firing `Lead` for every accepted submission is acceptable. | Moot while Meta is disabled. | accepted |
| A-14 | Forwarding user agent, `_fbp`, `_fbc` to Meta is acceptable; IP is not forwarded. | Moot while Meta is disabled. | accepted |

## Platform and technical

| ID | Assumption | Evidence / impact | Status |
|----|------------|-------------------|--------|
| A-15 | Cloudflare free plan covers Workers, static assets, D1 and cron at our volume. | COST_VERIFICATION: 100,000 requests/day, D1 5M reads and 100,000 writes/day, 5 cron triggers (we use 2). Whether a card is required is UNVERIFIED there. | confirmed (card question open) |
| A-16 | A free-plan Worker can run a 5-minute cron and make a few subrequests per run. | 50 subrequests per invocation; 10 ms CPU per invocation is tight. Batch size stays small. CPU use not measured yet. | open |
| A-17 | D1 `batch()` is one transaction; `UPDATE ... RETURNING`, partial indexes and foreign keys work. | The migration applied to a local D1 through wrangler (2026-11-14) and FK cascade works in plain SQLite. `batch` atomicity and `RETURNING` on D1 are still to be proven by WP-B tests. | open |
| A-18 | `ctx.waitUntil` gives enough time for one CAPI call and one webhook call. | Only latency; cron covers it. | open |
| A-19 | Turnstile is free without a card. | Not covered by COST_VERIFICATION. Optional; honeypot, fill time and rate limit work without it. | open |
| A-20 | CAPI accepts events with only `client_user_agent` (+ `fbp`/`fbc`) and dedupes on name + id. | Cannot be checked: no Meta account (D-023). | accepted (unverified) |
| A-21 | Meta may restrict a health-related data source. | Same. | accepted (unverified) |
| A-22 | GitHub free plan is enough for CI. | COST_VERIFICATION accepts it. Workflow written, never run. | open |
| A-23 | Wrangler static assets support SPA fallback with `/api/*` going to the Worker first. | Confirmed locally on 2026-11-14 with wrangler 4.162: `not_found_handling = "single-page-application"`, `run_worker_first = ["/api/*"]`. Not confirmed on deployed Cloudflare. | confirmed (local) |

## Added 2026-11-14

| ID | Assumption | Impact if wrong | Status |
|----|------------|-----------------|--------|
| A-24 | Airtable's update endpoint supports upsert (`performUpsert.fieldsToMergeOn`) with up to 10 records on the Free plan. From general knowledge of the Airtable API, not from a page fetched in this project. | Without upsert a retried batch could create duplicates; fallback is create plus a lookup by `lead_id` (costs extra calls). | open |
| A-25 | A monthly-limit 429 from Airtable can be told apart from a rate-limit 429 by its body. Not verified. | Covered either way: our own call counter pauses at the budget, and three consecutive 429s are treated as the monthly limit. | open |
| A-26 | Reaching 1,000 records makes Airtable reject creates with a 4xx. Exact status and body not verified. | Our own record counter pauses at 950 first. If the counter drifts (records deleted or added by hand), rows go dead and need a replay. | open |
| A-27 | The result screen can be a plain confirmation. The reference's real outcome screen was not observed (it depends on GTM); what was seen is a 5 s loader naming a rep, a "256-bit encrypted / never shared" line and a call number that a URL parameter can replace. None of that is reproduced. | Conversion on the last screen; needs the user's call (OQ-11). | open |
| A-28 | `ps_variable1` / `ps_variable2` (free-text headline and question override from the URL) are a content-spoofing hole and are not carried over. `?p=` and `?f=` are. | If ad campaigns rely on those parameters, headlines fall back to the default. | open |
| A-29 | The hearing-month list is static in the reference ("May" to "December", "Next year (2027)"), as observed on 2026-11-14. Kept identical. | Goes stale when the year changes (OQ-13). | accepted |
| A-30 | Of the reference's headline variants only the disability ones are wanted (ids 12, 22-30, 32). Car-accident, test and third-party-brand variants (31, 33) are dropped. | A campaign using a dropped id gets the default headline. | open |
| A-31 | The reference gives every visitor "You're Pre-Qualified for Up to $4,152/Month!" before any contact data and regardless of answers. Kept by user decision; not verified, and possibly misleading for visitors who already receive benefits. | Compliance and ad-policy exposure (R-18). | decided (flagged) |
| A-32 | The `dl_context` keys the reference sets through GTM (`selected_client*`, `qual-status`, lead grade) are not needed. They were not observed. | A downstream buyer expecting them would not get them. | open |
| A-33 | Storing answers as option slugs with the reference field name kept as `dataKey` satisfies "data fields identical". Exports reproduce the reference's field/label pairs. | Export format change only. | accepted |
