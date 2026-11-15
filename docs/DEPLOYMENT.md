# DEPLOYMENT

Status 2026-11-14. Everything below was done on the user's own Cloudflare Free account. No card was requested.

## Live
- URL: https://shashwat-funnel.funnel-backend.workers.dev (`funnel-backend` is the account's workers.dev subdomain; a custom domain such as `.dev` would cost money and was declined).
- Worker `shashwat-funnel` serves the built SPA (static assets) and the API under `/api/*`. Cron: every 5 minutes (outbox) and 03:17 UTC daily (retention). Preview URLs disabled (`preview_urls = false`).
- D1 database `benefits-funnel` (id in `backend/wrangler.toml`), migration `0001_init.sql` applied remotely.
- Secrets set with `wrangler secret put`: `ADMIN_TOKEN`, `DEDUPE_PEPPER`. Not set (features off): `AIRTABLE_TOKEN`, `META_CAPI_TOKEN`, `LEAD_WEBHOOK_SECRET`, `TURNSTILE_SECRET`.
- A local copy of the admin token is in `.secrets/admin-token.env` (git-ignored). Never commit it.

## Steps used
1. `npx wrangler login` (OAuth; needed a verified account email, error 10034 until verified).
2. `npm run build`, `npx wrangler deploy --dry-run`.
3. `npx wrangler d1 create benefits-funnel`; id written to `wrangler.toml`.
4. `npx wrangler d1 migrations apply benefits-funnel --remote`.
5. `npx wrangler deploy` from `backend/`.
6. `openssl rand -hex 32` piped into `wrangler secret put ADMIN_TOKEN` and `DEDUPE_PEPPER` (values never printed).
7. The first Worker name `benefits-funnel` was renamed to `shashwat-funnel`: new deploy, secrets re-set (new pepper, fine because no leads existed), old Worker deleted.

## Live checks run
Health 200; `/qualification-v30` 200; `/api/admin/leads` 401 without token and 200 with it; one real Chromium (desktop) run through the funnel with synthetic data stored two leads; both erased through the admin API; list empty afterwards.

## Status update 2026-11-15
Airtable sync: verified live (reported by the owner; record the date, the lead used and the Airtable record id here). The secrets line above reflects 2026-11-14, before Airtable was enabled. Meta Pixel and CAPI: implemented, tested against a local mock only, NOT verified live (pending a Meta token); `META_ENABLED=false`.

## Not verified on the live site
Mobile and in-app browsers, Meta (off, pending token), Airtable 429 and monthly-limit handling, rate limiting under load, email/phone deliverability.

## Enabling Airtable
See docs/AIRTABLE_SETUP.md. Set `AIRTABLE_ENABLED`, `AIRTABLE_BASE_ID`, `AIRTABLE_TABLE` in `wrangler.toml` vars, `wrangler secret put AIRTABLE_TOKEN`, redeploy, then run one live test and record the result here.
