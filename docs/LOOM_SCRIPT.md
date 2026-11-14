# LOOM_SCRIPT (5-minute outline)

Draft 2026-11-14. Do not record claims that are not true on the day. If the funnel is not deployed, say so and demo locally. If Meta and Airtable are only mocked, say that on camera.

Target: 5:00 maximum. Rehearse once with a timer.

| Time | Segment | Show | Say |
|---|---|---|---|
| 0:00-0:20 | Intro | Repo README | What it is: React funnel plus a lead pipeline that must not lose a lead. Three things to watch: Meta quality, reliability, practical choices |
| 0:20-1:15 | Funnel walk | Start screen, 3-4 questions including the conditional question 6, email, contact, result | One question per screen, flow is data in a shared package, validation and consent text come from one source, result shown only after the server's 200. Use synthetic data (example.com, 555-01xx) |
| 1:15-2:00 | Capture | Network tab, then lead row | Idempotency key per session, one atomic batch into D1, same 200 for retry and duplicate. Answers stay in D1 |
| 2:00-3:00 | Meta | META_TRACKING_PLAN, config flag, mock request log | Pixel and CAPI built but disabled; shared `event_id` for dedupe; allowlist of keys only. State plainly: verified against a local mock only, no live Meta event, and match quality is low by design because of health-data policy |
| 3:00-4:00 | Automation and resilience | Outbox table, mock Airtable, 429 case, dead row, replay | Why not n8n (cost, single point of failure). Batched Airtable upsert, quota pause, retries, dead letter, replay. Show failure then recovery on the mock |
| 4:00-4:40 | Admin and privacy | Stats, export (open the CSV), erasure refusing on a failed Airtable delete | Export reads D1 only, formula-safe CSV, erasure deletes the Airtable record first, retention |
| 4:40-5:00 | Close | SUBMISSION_NOTE | What is not verified: deployment, live Airtable, live Meta, legal review. Next steps |

Checklist before recording: dev server running on synthetic data; `ADMIN_TOKEN` not visible on screen; no real personal data in any export; browser dev tools zoomed.
