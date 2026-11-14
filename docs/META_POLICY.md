# Meta Pixel / CAPI policy notes: disability-benefits lead-gen funnel

Access date for all sources: 2026-11-14. This is research, NOT legal advice. "POLICY" = text retrieved from the official source (paraphrased by a fetch summarizer, not verbatim reads of the raw page). "INTERPRETATION" = my reading. Many Meta help pages are JS-rendered/localized and returned only titles; those claims are marked UNVERIFIED.

## 1. Prohibited data categories and scope

POLICY (Business Tools Terms, https://www.facebook.com/legal/technology_terms, accessed 2026-11-14): advertisers may not share data that includes or is based on health information, financial information, consumer report information, or other categories of sensitive information (including as defined by applicable law); children under 13; identifiers Meta does not permit (example: social security or credit card numbers); contact information not hashed as required. Names of events, conversions and audiences must not reflect or point to those categories. (Retrieved via a Hindi-locale render; wording summarized. Search result corroborates: https://www.facebook.com/legal/terms/businesstools/preview, accessed 2026-11-14.)

POLICY (Meta Commercial Terms, https://www.facebook.com/legal/commercial_terms, via search snippet only, accessed 2026-11-14): restriction on using Meta products to collect health or financial info, with narrow exceptions. Verbatim text UNVERIFIED.

POLICY (Help Center "About Sensitive Health Information", https://www.facebook.com/business/help/361948878201809, search snippet only, accessed 2026-11-14): Meta's signals filtering may flag Business Tools data as potentially sensitive health data and keep it out of ads ranking/optimization. Listed categories (sexual/reproductive health, mental health, medical devices, locations revealing a condition) come from the snippet; full page body not retrievable, UNVERIFIED. Related pages "About Prohibited Information" (361948878201809 locale variants) body also not retrievable: UNVERIFIED.

POLICY (Pixel conversion-tracking docs, https://developers.facebook.com/docs/meta-pixel/implementation/conversion-tracking, accessed 2026-11-14): from 2025-09-02, custom conversions suggesting "specific health conditions" or financial status are flagged and blocked from ad campaigns.

POLICY (prohibited domains, https://www.facebook.com/business/help/851247612299604, snippet only, accessed 2026-11-14): Meta may block sites from sending events if they primarily serve people likely to have suffered certain harms. UNVERIFIED in full.

Personal Attributes ad policy (transparency.meta.com ad-standards): fetch returned 404 for both URLs tried. UNVERIFIED. Special Ad Categories help page (https://www.facebook.com/business/help/298000447747885): body not retrievable. UNVERIFIED. Commonly understood categories are credit, employment, housing, social issues/elections/politics; disability benefits is not obviously one, but verify.

INTERPRETATION: a Social Security disability qualification funnel is squarely in scope of the "health information" and likely "financial information" categories. Disability status, medical condition, and benefit eligibility are health data; any event, URL, title, or parameter revealing them is risky. Even the fact that a user is on this funnel can imply a disability. Also note ad-side Personal Attributes rules (UNVERIFIED text) generally bar ads implying knowledge of a person's disability/medical condition. Related litigation exists (In re Meta Pixel Healthcare Litigation, per Meta 10-Q filings, https://www.sec.gov/Archives/edgar/data/0001326801/000162828026066773/meta-20260930.htm, snippet, 2026-11-14): litigation risk is independent of Meta policy.

## 2. Hashed email/phone on a Lead event

POLICY: hashed contact info is the permitted format (Terms 1.h(ii) above; hashing spec in section 3). Hashing does not change the category prohibition: the prohibition is on data "that includes or is based on" health/financial info.

INTERPRETATION: sending hashed em/ph alongside a Lead event whose context (URL, title, event name, referrer) reveals a disability-benefits funnel effectively tags an identified person as a disability-benefits seeker. That is the highest-risk combination. Hashes are matchable to Meta accounts and are not anonymous. Treat as too risky unless counsel approves, with explicit consent. Defensible minimal setup (my recommendation):
- Prefer no Pixel/CAPI at all on pages that reveal the topic; if used, only on a neutral-branded domain/path.
- Generic standard event only (`Lead`), no custom_data, no answers to qualification questions, no value/content fields, no custom event names that describe the condition.
- Neutral URLs and titles (e.g. /start, /step-2, `<title>Get Started</title>`); strip query strings and referrer; set `event_source_url` to a sanitized URL.
- No qualification answers or eligibility outcome ever reach the browser Pixel or CAPI.
- Consent gating: load Pixel only after affirmative opt-in (CMP); honor `opt_out` / `data_processing_options` (shown in CAPI examples, https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api, 2026-11-14). Apply stricter state rules via counsel.
- If CAPI user_data is used, prefer minimal: client_ip_address, client_user_agent, fbp/fbc, and at most hashed email only after explicit consent and counsel review; skip phone/name/DOB.
- Do not optimize to qualified/approved outcomes; keep conversion names neutral.

## 3. CAPI payload, dedup, hashing

POLICY (https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api, 2026-11-14):
- POST `https://graph.facebook.com/{API_VERSION}/{PIXEL_ID}/events` with `access_token` (docs example shows v27.0).
- Body: top-level `data` array (up to 1,000 events). Each event: `event_name`, `event_time`, `action_source`, `user_data`, optionally `custom_data`, `event_source_url`, `event_id`, `opt_out`, `data_processing_options`.
- Docs page gives no definitive required-field list (points to a separate required-parameters page; not fetched, UNVERIFIED). Examples consistently include event_name, event_time, action_source, user_data. Website events require client_user_agent (per customer-info page).
- event_time: Unix seconds; not older than 7 days or the whole request errors.
- `test_event_code`: from Events Manager > Test Events; top-level key beside `data`; remove in production. Test events still flow into Events Manager.

Example (INTERPRETATION, assembled from the above):
```json
{"data":[{"event_name":"Lead","event_time":1763100000,"action_source":"website",
"event_id":"<same uuid as browser eventID>","event_source_url":"https://example.com/start",
"user_data":{"client_ip_address":"...","client_user_agent":"...","fbp":"fb.1.<ts>.<rand>","fbc":"fb.1.<ts>.<fbclid>"}}],
"test_event_code":"TEST12345"}
```

Dedup POLICY (https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events, 2026-11-14): browser `eventID` must equal server `event_id` AND `event` equals `event_name`. Browser: `fbq('track','Lead',{}, {eventID:'ID'})`. Dedup only within 48 hours of first event with that event_id. Fallback: same event_name + fbp and/or external_id, only if browser event arrives first. Normally the first-received event is kept. Same event_id+event_name repeated to CAPI keeps first copy (retry-safe).

Hashing POLICY (https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters, 2026-11-14); SHA-256, hex digest implied (digest encoding not stated in the fetched text; UNVERIFIED):
- em: trim, lowercase. ph: strip symbols/letters/leading zeros, include country code. fn/ln: lowercase, no punctuation, UTF-8. db: YYYYMMDD. ge: f or m. ct: lowercase, no spaces/punctuation. st: US 2-letter lowercase. zp: lowercase, no spaces/dashes, US first 5. country: lowercase ISO alpha-2. external_id: recommended, hash recommended per general note (the page says it must be consistent across channels).
- Do NOT hash: client_ip_address, client_user_agent, fbc, fbp.
- fbp format `fb.{subdomain_index}.{creation_time}.{random}` from `_fbp` cookie; fbc `fb.{subdomain_index}.{creation_time}.{fbclid}` from `_fbc` cookie or fbclid query param. INTERPRETATION: fbclid in URL must be captured before URL sanitization; cookies set only after consent.

## 4. Pixel automatic features and URL leakage

POLICY (https://developers.facebook.com/docs/meta-pixel/implementation/conversion-tracking, 2026-11-14): Pixel auto-fires PageView on every load and records the page/referrer URL; custom conversions match on URL strings.

POLICY (https://developers.facebook.com/docs/meta-pixel/advanced/advanced-matching, 2026-11-14): manual advanced matching passes user data in fbq('init') third argument and the Pixel hashes it with SHA-256; automatic advanced matching is configured in Events Manager; the page does not detail what it collects or how to disable it. The Help Center article (https://www.facebook.com/business/help/611774685654668) body was not retrievable: UNVERIFIED. Automatic events / button-click and form-field collection details: UNVERIFIED (not found in fetched official text).

INTERPRETATION / mitigation:
- In Events Manager > Data Sources > Settings: turn OFF automatic advanced matching and any automatic event/button-click/form-field collection options if present (UI labels UNVERIFIED); do not call fbq('init') with user data.
- Page title, URL path, query string and referrer are sent with PageView by default. A title like "Social Security Benefits Qualification" and URLs containing "disability" would be transmitted. Use neutral titles/paths, avoid sensitive terms in query params, and consider suppressing or replacing the Pixel-recorded URL (e.g. only fire Pixel on a neutral thank-you route, or use server-side-only events with sanitized event_source_url). Verify in Test Events and Pixel Helper what URL/title is actually sent.
- Avoid custom conversions or audiences defined on URL strings containing health terms (blocked per 2025 policy note above).
- Ad creative and targeting remain subject to Personal Attributes policy (text UNVERIFIED) and possible Special Ad Category requirements (UNVERIFIED).

## Gaps to close before launch
Retrieve in a browser: transparency.meta.com Advertising Standards "Personal Attributes", Business Help articles 361948878201809, 611774685654668, 298000447747885, CAPI required-parameters page; get counsel review (HIPAA does not apply by default, but FTC, state privacy laws such as WA My Health My Data, and wiretap litigation may).
