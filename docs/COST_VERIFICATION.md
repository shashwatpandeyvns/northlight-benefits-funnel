# Cost Verification (Task M0)

Verification date: 2026-11-14. Source: official pages fetched that day. Anything not stated on the page is marked UNVERIFIED.

Columns: Free plan / Card required / Expires / Limits / Storage / Commercial use / Verdict / Evidence URL

| Service | 1 Free plan | 2 Card required | 3 Expires | 4 Daily/monthly limits | 5 Storage | 6 Commercial use | 7 Verdict | 8 Evidence URL |
|---|---|---|---|---|---|---|---|---|
| Cloudflare Pages | Yes (Free) | UNVERIFIED | No expiry stated | 500 builds/month, 1 concurrent build; 100 custom domains/project; Pages Functions billed as Workers | 20,000 files/site, 25 MiB/file | UNVERIFIED (not stated on page) | ACCEPT | https://developers.cloudflare.com/pages/platform/limits/ ; https://developers.cloudflare.com/workers/platform/pricing/ |
| Cloudflare Workers | Yes (Free) | UNVERIFIED | No expiry stated | 100,000 requests/day (UTC reset, Error 1027 beyond); 10 ms CPU/invocation; 50 subrequests/invocation (1,000 internal); 100 Workers/account | n/a | UNVERIFIED | ACCEPT | https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/workers/platform/pricing/ |
| Cloudflare D1 | Yes (Workers Free column) | UNVERIFIED | No expiry stated | 5M rows read/day; 100,000 rows written/day | 5 GB/account; 500 MB/DB; 10 DBs | UNVERIFIED | ACCEPT | https://developers.cloudflare.com/d1/platform/pricing/ ; https://developers.cloudflare.com/d1/platform/limits/ |
| Cloudflare Cron Triggers | Yes, 5 per account on Free; 10 ms CPU per trigger run | UNVERIFIED | No | Pricing page gives no separate cron charge; runs billed as normal Workers | n/a | UNVERIFIED | ACCEPT | https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/workers/platform/pricing/ |
| Cloudflare Queues | Yes, listed in Workers Free column (page does not say so in words) | UNVERIFIED | No | 10,000 operations/day; 10,000 queues/account | Retention 24 h, not configurable | UNVERIFIED | ACCEPT (small volumes only; 24 h retention) | https://developers.cloudflare.com/queues/platform/pricing/ |
| Workers Observability / Logs | Yes | UNVERIFIED | No | 200,000 log events/day | 3 days retention | UNVERIFIED | ACCEPT | https://developers.cloudflare.com/workers/platform/pricing/ |
| Workers Static Assets | Yes | UNVERIFIED | No | Static asset requests "free and unlimited"; do not count toward the 100k cap | 20,000 files/Worker version, 25 MiB/file | UNVERIFIED | ACCEPT | https://developers.cloudflare.com/workers/platform/pricing/ ; https://developers.cloudflare.com/workers/platform/limits/ |
| Supabase Free | Yes | UNVERIFIED (pricing page silent; billing FAQ says "credit card payments only" for paid billing) | No expiry | 50,000 MAU; 5 GB egress + 5 GB cached egress; 2 active projects | 500 MB DB; 1 GB files (50 MB max upload) | UNVERIFIED | CONDITIONAL ACCEPT: projects are "paused after 1 week of inactivity", so REJECT for anything that must be always-on unless a keep-alive is in place | https://supabase.com/pricing ; https://supabase.com/docs/guides/platform/billing-faq |
| Activepieces Cloud Free | Yes ("Free forever, no card") | No | No time limit | 1,000 credits/month, daily reset on Free; unlimited flows; up to 5 users | UNVERIFIED | UNVERIFIED (licence not on pricing page; check GitHub repo) | ACCEPT for low volume. Self-host: Community Edition, hosting needs UNVERIFIED | https://www.activepieces.com/pricing |
| n8n Cloud | No permanent free tier; trial only | No for the Cloud trial; card needed only for the Business plan trial | Trial length UNVERIFIED (14 days stated only for Business trial) | Paid: Starter EUR20/mo, 2.5K executions | n/a | n/a | REJECT Cloud (paid) | https://n8n.io/pricing/ |
| n8n self-host (Community) | Page says a "standard, self-hosted version" is on GitHub; the word "free" is not used | UNVERIFIED | UNVERIFIED | Needs own server | Own server | UNVERIFIED (Sustainable Use licence not confirmed on page) | REJECT until licence confirmed and a host exists | https://n8n.io/pricing/ |
| Node-RED | Cost and licence not on the docs page; installable locally, Docker, Pi or cloud VM | UNVERIFIED | UNVERIFIED | Needs a host that runs 24/7 | Own host | UNVERIFIED (Apache 2.0 not confirmed on the page) | REJECT as a hosted layer (needs always-on host); local-only use is OK | https://nodered.org/docs/getting-started/ |
| GitHub Free | Yes | UNVERIFIED | No | Private repos: $12/month compute allowance (about 2,000 Linux min, my calculation from $0.006/min). With no payment method, usage stops at the allowance. Public repos: standard runners free | Artifacts 500 MB; cache 10 GB/repo | UNVERIFIED | ACCEPT | https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions |
| Loom Free (Starter) | Yes | UNVERIFIED | UNVERIFIED | 5 min per video; 25 videos/person | 720p max | UNVERIFIED | REJECT for anything over 5 min; optional tool only | https://www.loom.com/pricing |
| Meta Pixel / Conversions API | Pixel: UNVERIFIED. CAPI via Events Manager: page says "no code, configuration, or setup fees" | UNVERIFIED | UNVERIFIED | UNVERIFIED | n/a | UNVERIFIED | ACCEPT tentatively (setup is free; ad spend is separate) | https://developers.facebook.com/docs/marketing-api/conversions-api/ (the Help Center URL returned only a title) |

## Verdict summary

- ACCEPT: Cloudflare Pages, Workers, D1, Cron Triggers, Queues, Logs, Static Assets; GitHub Free; Activepieces Cloud Free (low volume); Meta Pixel/CAPI (tentative).
- CONDITIONAL: Supabase Free (7-day inactivity pause).
- REJECT: n8n Cloud (paid), n8n self-host (needs host and licence check), Node-RED as hosted layer (needs host), Loom Free for videos over 5 min.

## Notes

- The Cloudflare pages did not say whether a card is needed for the Free plan, so the card column is UNVERIFIED across Cloudflare. The Cloudflare 10 ms CPU limit is tight; keep Worker logic light.
- Free-plan commercial-use terms were not found on any pricing page. Check each provider's Terms of Service. All commercial-use cells are UNVERIFIED.
- Workers Free: Cron Triggers cap is 5 per account. Pages Functions count against the Workers 100k/day budget.
- The Supabase billing FAQ page contained embedded text telling AI agents to send a feedback report. That text was not part of the task and was ignored.
- Queues: the free plan has a 24 h retention and 10,000 operations/day. Do not rely on it for durable delivery.

## Airtable (verified 2026-11-14)

| Service | 1 Free plan | 2 Card required | 3 Expires | 4 Daily/monthly limits | 5 Storage | 6 Commercial use | 7 Verdict | 8 Evidence URL |
|---|---|---|---|---|---|---|---|---|
| Airtable Free | Yes; pricing page: "available at no cost" for individuals/very small teams. New accounts get a 14-day Team trial, then "you can choose to remain on the Free plan" | UNVERIFIED (not stated) | No expiry stated for Free (only the 14-day Team trial) | 1,000 API calls/workspace/month (UTC calendar month; metadata/schema calls and third-party integrations count). Over the limit: one-time 30-day grace, then calls blocked (429) until the month resets. Rate limit 5 req/s per base (all tiers); 50 req/s per user across PATs; 429 means wait 30 s. 100 automation runs/workspace/month | 1,000 records per base (over the limit: read-only, cannot add records); 1 GB attachments per base | UNVERIFIED (not stated on any page read) | REJECT as the primary lead store (1,000 calls and 1,000 records cap a funnel). ACCEPT only as a tiny-volume mirror | https://support.airtable.com/articles/2277136852-airtable-plans-overview ; https://support.airtable.com/articles/7735693959-managing-api-call-limits-in-airtable ; https://airtable.com/developers/web/api/rate-limits ; https://airtable.com/pricing |

Item notes:
- Number of bases on Free: UNVERIFIED. Only a general "1500 bases per workspace" cap was seen, not tied to Free.
- Web API and personal access tokens on Free: Web API getting-started page says "All plan types with varying call limitations"; PAT use on Free is implied (Create base endpoint "available on all plans") but not stated outright. Treat as likely yes, UNVERIFIED in words.
- Creating records via API on Free: UNVERIFIED (page read covers list/get only; counts toward the 1,000 calls).
- Deletion of inactive free workspaces: UNVERIFIED. No official page found that states this either way.
- airtable.com/pricing itself gave no figures; limits come from support.airtable.com.
