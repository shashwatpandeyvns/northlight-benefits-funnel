# Reverse-Engineering Report: reference funnel (M1)

Source: https://funnel.disabilitypath.org/qualification-v30, observed 2026-11-14.
Method: no REA tool exists in this environment. Playwright (Chromium, desktop 1440x900 and mobile 390x844) plus static reading of the served HTML and JS. Raw artifacts are in `tools/re/` and `docs/reverse-engineering/screenshots/`.
Safety: synthetic data only. Every `POST /api/lead` was aborted via `page.route`, so no lead was sent. Clarity, GTM, ipify, Vercel analytics and the third-party webhook were blocked and logged. No anti-bot or auth was bypassed or encountered.
Labels: OBSERVED = seen in a real run. FROM CODE = read from the bundle, not walked. NOT OBSERVED = unknown.
Provenance note: this was compiled from a subagent's text report. Spot-check the question table against `tools/re/raw-*.json` before treating it as final.

Lead architect note, 2026-11-14:
- Spot-check done against `tools/re/raw-desktop.json` and the step table and router inside `tools/re/bundle.js`. All 22 rows (ids, order, option sets, next steps) agree. The "Yes with other Q2" case in row 6 goes to `visit` (read from the router, not walked). Exact wording, which this table abbreviates, was taken from the raw capture into `shared/src/flow/questions.ts`; `shared/test/flow.report.test.ts` parses this table and fails if the two drift apart.
- Row 19 in full: May, June, July, August, September, October, November, December, "Next year (2027)". The list is static in the reference.
- Section 4 "Decide the disqualification rule" and "Confirm whether TrustedForm is required" are decided: nothing disqualifies, attorney = yes is flagged; no TrustedForm.
- Section 5, last bullet ("Do not copy the reference brand, headline claims or the named attorney firms") is superseded by the user: headline claim and firm names are kept, brand is not.
- `tools/re/` is git-ignored. It holds third-party code and the third-party key mentioned in section 3.

## 1. Visual (OBSERVED)
- Page background `#f5f4f1`. Sticky header `#6D29FF` with a "DP" logo.
- Start H1 32px/600. Tiles 190px tall, radius 12. Option buttons and progress fill `#6128DB`.
- Progress bar fixed at the bottom, 6px, from 15% to 100%.
- Fonts: Roboto; Plus Jakarta Sans on email, contact and result; DM Sans on the loading overlay.
- Stack: Preact SPA, Tailwind 4.3.1, Vite, hosted on Vercel.

## 2. Functional
Routes (OBSERVED): `/qualification-v30` -> `/<id>` -> `/email` -> `/contact` -> `/result`. Browser back/forward works and query strings are preserved.
- Answers auto-advance after 260ms. There is no on-screen Back button.
- YES/NO on the start screen both go to `receiving_ben`.
- URL overrides: `?p=<id>` picks a headline variant, `?ps_variable1/2` overrides headline text, `?f=` sets the age in the question.
- 22 question screens. No disqualification path was observed: every route reaches `/email`.
- Submit is fire-and-forget. The UI goes to `/result` even when the request is aborted. No error state, no retry.
- `/result` shows a roughly 5s loading overlay, then a blank page. The real outcome screen is NOT OBSERVED (it depends on GTM, which was blocked).

### Question inventory
| # | id | Question | Options | Next |
|---|---|---|---|---|
| 1 | receiving_ben | Which disability benefits are you receiving? | SSD / SSI / Both / None | page_sm72h5 |
| 2 | page_sm72h5 | Hours per week working? | Not working / 20 or less / More than 20 | Not working -> lastworked; else fiveyearwork |
| 3 | lastworked | When did you last work? | Within 4 months / 4-7 months / 7-12 months / More than 12 months | fiveyearwork |
| 4 | fiveyearwork | Years employed in the past 10? | Less than 2 / 2-4 / 4-6 / More than 6 | <4 -> page_lyensr; else outofwork |
| 5 | page_lyensr | Total asset value (excluding house and car)? | Less than $2000 / More than $2000 / Not Sure | outofwork |
| 6 | outofwork | Out of work at least a year due to disability? | Yes / No | Yes and Q2 "Not working" -> conditionstart; No -> visit; Yes with other Q2 = FROM CODE |
| 7 | conditionstart | When did your condition start keeping you from working? | Within 6 months / 6-12 months / More than 1 year / Not sure | visit |
| 8 | visit | Seeing a doctor or taking prescribed medication? | Yes / No | Yes -> page_igxwft; No -> page_zbkz5e |
| 9 | page_zbkz5e | Last doctor visit? | Within 12 months / More than 12 months ago / Haven't had one | page_igxwft |
| 10 | page_igxwft | Pending SSD application? | Yes / No | Yes -> attorney; No -> page_1kwm6b |
| 11 | attorney | Represented by an attorney or advocate? | Yes / No | Yes -> attorneyfirm; No -> page_9rrpa3 |
| 12 | attorneyfirm | Which firm is helping you? | 8 named firms / Other-None | page_9rrpa3 |
| 13 | page_9rrpa3 | Was your application denied? | Yes / No | Yes -> page_sozf2w; No -> page_1kwm6b |
| 14 | page_sozf2w | Where are you in the process? | Waiting on first decision / First decision denied / Requested reconsideration / Requested hearing | Waiting -> page_ddujlp; First denied -> page_denialage; Recon -> page_reconstatus; Hearing -> page_doic6e |
| 15 | page_reconstatus | Reconsideration status? | Got denied / Pending | denied -> page_denialage; pending -> page_ddujlp |
| 16 | page_denialage | How long ago was the denial? | Less than 45 days / More than 45 days | page_1kwm6b |
| 17 | page_doic6e | Hearing status? | Waiting to be scheduled / Hearing scheduled / Already happened, waiting on decision | scheduled -> page_6dkfid; others -> page_ddujlp |
| 18 | page_ddujlp | How long have you been waiting? | <3 / 3-6 / 6-9 / >9 months | page_1kwm6b |
| 19 | page_6dkfid | Hearing month? | May-December / Next year | page_1kwm6b |
| 20 | page_1kwm6b | Gender? | Male / Female / Non-Binary / Prefer not to respond | page_uhs14w |
| 21 | page_uhs14w | Age range? | Under 40 / 40-49 / 50-54 / 55-63 / 64 or older | page_8w2qbu |
| 22 | page_8w2qbu | Marital status? | Single / Married / Widowed / Divorced / Separated | /email |

### Validation (OBSERVED)
- Email: empty gives "This is a required field"; `a@b` gives "Please enter a valid email address". Some inputs are caught only by the browser's native check.
- Contact: empty gives "Required" x3. Phone needs 10 digits, or 11 starting with 1, and auto-formats to `(555) 010-0100`.
- DEFECT: `25550100100` is accepted and silently drops the first digit.

## 3. Technical
- GTM-N34KZ7BB loads 3s after window load. Clarity is on a 5% sample. IP lookup via ipify plus a first-party `/api/ip`.
- The bundle pushes dataLayer events "Page Viewed: <id>" and "Headline Variant Selected". No `fbq`, TrustedForm or Jornaya in the bundle.
- Submit body (`POST /api/lead`): `dl_context` plus `firstName`, `lastName`, `phone`. `dl_context` holds all URL params, `facebook_fbc`/`facebook_fbp`, `IP_funnel` and every `PPR_*` answer.
- A call-screen webhook to a third-party automation host carries an API key embedded in the public chunk and sends the whole `dl_context` including PII. It never fired in testing. The key is deliberately not reproduced here.
- Reference defects: `?phone=` controls the `tel:` number on `/result`; a `test_client` QA hook and debug `console.log` remain in production; off-vertical car-accident and test headline variants; consent text says "Continue" but the button says "See What I Am Eligible For"; typos "Non - Binary", "waiting ?".
- NOT OBSERVED: `/api/lead` response and status codes, GTM-set `dl_context` keys (`selected_client*`, `qual-status`), the webhook beacon, terms and privacy pages.

## 4. Requirements mapping
| Priority | Requirement | Test |
|---|---|---|
| P0 | Reproduce the 22 questions and the branching table | Unit test of the branch graph, one E2E per branch |
| P0 | Decide the disqualification rule (attorney / pending application) | Needs your decision |
| P0 | Email and contact validation; fix the phone digit-drop defect | Vitest on normalizer, including the 11-digit case |
| P0 | Awaited submit with error state, retry and allowlisted payload | Playwright with a failing API |
| P0 | Capture UTM and fbclid across steps | E2E with query string |
| P0 | Consent copy matching the button label | Visual check, copy sign-off |
| P0 | Server-driven outcome screen | E2E |
| P1 | Selected state, Back button, non-jumping progress bar | E2E, a11y |
| P1 | First-party step events instead of GTM | Event log in D1 |
| P1 | Consent gating of any third-party tag | E2E |
| P1 | Confirm whether TrustedForm is required | Needs your decision |
| P2 | Guard `/contact` and `/result` against direct access; noscript message; no QA hooks | E2E |

## 5. Privacy notes for the rebuild
- Answers cover benefit status, medical care and an attorney firm name. Treat all of it as sensitive. None of it goes to Meta or any third party.
- The reference sends the full answer set and PII to a third-party webhook. Do not replicate that. The rebuild stores answers in D1 only.
- Do not copy the reference brand, headline claims or the named attorney firms.
