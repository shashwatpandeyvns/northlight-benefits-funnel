# META_TRACKING_PLAN

Principle: this is a disability-related funnel. Meta gets only generic, non-descriptive conversion signals. Nothing a visitor answers, and nothing that identifies them by contact detail, leaves our systems toward Meta. Tracking is optional and off by default; lead capture never depends on it.

STATUS (user decision 2026-11-14, DECISIONS D-023): the user skipped the Meta account. Pixel and CAPI code will be built to ship DISABLED (`META_ENABLED=false`) and will be verified only against a local mock server (`tests/mocks/meta-mock`, work package WP-D). As of 2026-11-14 neither the Meta code nor the mock exists, and no verification of any kind has happened. Nothing in this project has been or will be described as verified against Meta. T-073 (Test Events) is dropped. Every "TO VERIFY" below therefore stays open: deduplication, acceptance of the minimal `user_data`, match quality and the event age window are unproven.

The assignment asks for high-quality events with strong matching. This plan deliberately does the opposite for identifiers (no hashed email or phone) because the funnel collects disability and benefit data, which Meta's terms restrict (docs/META_POLICY.md). The trade-off is stated in the submission note.

## 1. Events

| Event | Where | Trigger | Parameters |
|-------|-------|---------|------------|
| `PageView` | Browser Pixel | Once on initial load (after URL cleanup) | none |
| `Lead` | Browser Pixel | After `/api/leads` returns 200 | none; `eventID = lead-<idempotency key>` |
| `Lead` | Server CAPI (outbox) | After the lead is committed | same `event_id`; fields per section 3 |

Not sent, by design: per-step events, `ViewContent`, `CompleteRegistration`, custom events, any `custom_data`, any "qualified"/"disqualified" signal. `Lead` fires for every accepted contact submission regardless of qualification outcome, so the event does not encode answers (D-009).

Residual disclosure: the mere fact that a browser produced a `Lead` on this site is itself a (weak) inference. This is accepted and documented in the privacy policy; it is the minimum needed for conversion measurement.

## 2. Browser Pixel rules

1. Load only if `META_ENABLED=true` and a Pixel ID is configured (and, if consent gating is switched on, after the visitor's choice - see OQ-9).
2. Before loading: capture attribution params into memory, write `_fbc` ourselves from `fbclid` (`fb.1.<ms timestamp>.<fbclid>`) if absent, then strip the query string with `history.replaceState`. The Pixel therefore sees a clean URL (campaign names can themselves contain sensitive words).
3. `fbq('set', 'autoConfig', false, PIXEL_ID)` before `init`: disables automatic event detection (button text, form field and page metadata collection).
4. `fbq('init', PIXEL_ID)` with no second argument: no advanced matching, manual or automatic. Automatic advanced matching must also be switched off in Events Manager (manual setup step, runbook).
5. Page URLs are neutral (`/`, `/q/<n>`, `/email`, `/contact`, `/result`; D-027) and `<title>` is identical for every step. `autoConfig` is off, so the Pixel does not scrape button text or form fields.
6. No `<noscript>` image pixel (it cannot honor the rules above).
7. Loading is non-blocking and wrapped in try/catch; an ad blocker or script error changes nothing in the funnel.
8. No other third-party scripts (no GTM, GA4, Clarity).

## 3. Conversions API payload (allowlist)

Endpoint: `POST https://graph.facebook.com/<API_VERSION>/<PIXEL_ID>/events` with the access token. `<API_VERSION>` is pinned at implementation: TO VERIFY (current supported Graph API version).

```json
{
  "data": [
    {
      "event_name": "Lead",
      "event_time": 1700000000,
      "event_id": "lead-<idempotency key>",
      "action_source": "website",
      "event_source_url": "https://<host>/",
      "user_data": {
        "client_user_agent": "<UA captured at submission>",
        "fbp": "<_fbp cookie value, if present>",
        "fbc": "<_fbc cookie value, if present>"
      }
    }
  ],
  "test_event_code": "<only when META_TEST_EVENT_CODE is set>"
}
```

Allowlist (the builder constructs the object from these keys only; a test fails on any other key):
`event_name`, `event_time`, `event_id`, `action_source`, `event_source_url`, `user_data.client_user_agent`, `user_data.fbp`, `user_data.fbc`, optional `user_data.client_ip_address` only when `META_SEND_IP=true` (default false, OQ-3), optional `data_processing_options*` (see below), top-level `test_event_code`.

Forbidden (never present, raw or hashed): `em`, `ph`, `fn`, `ln`, `ge`, `db`, `ct`, `st`, `zp`, `country`, `external_id`, `lead_id`, `custom_data`, `content_name`, `content_category`, `value`, `currency`, answers, qualification status, variant names, UTM values, full URLs with paths or query strings.

Implementation guard: `buildMetaLeadEvent(input: MetaSafeInput)` where `MetaSafeInput` (`shared/src/integrations/destinations.ts`) is `{ eventId, eventTimeSec, origin, userAgent, fbp?, fbc?, ip? }`. The processor loads only the `MetaLeadView` type (`backend/src/db/types.ts`) for this destination; it never queries `lead_answers` or contact columns. Allowed keys are the constants `META_EVENT_KEYS`, `META_USER_DATA_KEYS`, `META_TOP_LEVEL_KEYS`.

`event_source_url` is always `origin + "/"`.

Limited Data Use: `data_processing_options` (e.g. `["LDU"]` with country/state) can be enabled by config if the user/legal wants it. Exact semantics TO VERIFY against Meta documentation before enabling.

Acceptance of the minimal `user_data` set by CAPI and resulting match quality: ASSUMPTION A-20, TO VERIFY in Test Events.

## 4. Deduplication

- Browser and server send `event_name = "Lead"` with the same id (`eventID` / `event_id`). Meta is expected to deduplicate on that pair (TO VERIFY in Test Events, T-073).
- Server retries reuse the same `event_id` and original `event_time` (submission time), so at-least-once delivery does not inflate counts.
- Duplicate contacts (same person re-submitting with a new session) produce no server event; the browser may still fire one `Lead`. Accepted (D-008).
- Events older than Meta's accepted age window are pointless to retry. Window: TO VERIFY; the default backoff schedule completes within a few hours, and bulk replay warns when `event_time` is older than the configured `META_MAX_EVENT_AGE_HOURS`.

## 5. Failure handling

| Condition | Classification | Result |
|-----------|----------------|--------|
| Network error, timeout (10 s), HTTP 5xx, 429 | retryable | backoff, then `dead` after max attempts |
| HTTP 400 (invalid payload), 401/403 (token) | permanent | `dead` immediately; visible in `/api/admin/stats`; fix config then bulk replay |
| Meta disabled or unconfigured at send time | skipped | `cancelled` |

Error bodies from Meta are stored truncated (500 chars) in `outbox.last_error`; they contain no user data because we send none.

## 6. Configuration

| Name | Default | Notes |
|------|---------|-------|
| `META_ENABLED` | `false` | Master switch for Pixel and CAPI |
| `META_PIXEL_ID` | unset | Public; injected into the SPA at build or via inline config |
| `META_CAPI_TOKEN` | unset | Worker secret |
| `META_TEST_EVENT_CODE` | unset | Never set in production except during the smoke test |
| `META_API_BASE` | `https://graph.facebook.com` | Pointed at the local mock in tests. Automated tests never call the real host |
| `META_SEND_IP` | `false` | OQ-3 |
| `META_LDU` | `false` | Limited Data Use flag |
| `META_REQUIRE_CONSENT` | `false` | Gate Pixel/CAPI on an explicit tracking choice (OQ-9); when true and no consent, no `meta_capi` outbox row is created |

## 7. Platform risks (not controllable by us)

- Meta may categorize the site/data source as health-related and restrict lower-funnel events or custom audiences (A-21, R-06). TO VERIFY in Events Manager after setup.
- Domain verification / event configuration on a `*.workers.dev` hostname may not be possible (R-07). TO VERIFY.
- Ad copy and landing copy must not assert or imply personal attributes ("Are you disabled?"). The first-question wording will be reviewed against Meta's personal-attributes policy during T-013.

## 8. Verification checklist (M7/M9)

- [ ] Unit: payload keys are a subset of the allowlist for randomized inputs.
- [ ] Unit: builder input type cannot carry answers/contact (compile-time) and processor query for `meta_capi` does not touch `lead_answers`.
- [ ] E2E: all requests to `facebook.com`/`facebook.net` captured; query/body contain no answer values, no email/phone/name fragments, no hashes of them, and `dl`/`rl` are clean.
- [ ] E2E: with Pixel blocked, lead is stored and thank-you shown.
- [ ] Integration: CAPI 500 then 200 results in exactly one `delivered` row and two log rows.
- [ ] E2E against the local mock with `META_ENABLED=true`: exactly one browser `Lead` and one server `Lead` with the same event id.
- [ ] With `META_ENABLED=false` (the shipped state): zero requests to any Meta host from browser or Worker.
- Dropped: manual Test Events check (no Meta account). Do not tick, do not claim.
