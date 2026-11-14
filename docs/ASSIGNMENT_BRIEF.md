# Assignment Brief (source of truth for what is being graded)

Added 2026-11-14 from the user's original assignment text. Every plan, task and test must trace back to this file. Do not drop these points.

## Task
1. Build a similar funnel in React. Improving design, UX or adding features is encouraged.
2. Capture the lead from the form.
3. Send high-quality conversion events to Meta. The assignment says event quality, matching and deduplication matter a lot.
4. Route the lead through an automation layer into a structured database. The assignment says they typically use n8n -> Airtable.
5. Make the whole system resilient: failures must be visible and recoverable.
6. Free to beautify, add features, harden reliability and observability, and improve data quality.

## Deliverables (5)
1. Live link to the React funnel.
2. GitHub repository.
3. Links / exports of the automation and database layer.
4. Short Loom video, max 5 minutes, walking through the full flow and key decisions.
5. Brief written note, at most 1 page: assumptions, trade-offs, anything extra built.

## What evaluators look for
High agency and strong systems thinking, especially:
- Tracking quality for Meta
- Reliability of the lead flow
- Practical engineering decisions

## Listed tools and freemium status (checked 2026-11-14 unless marked)
Rule: use a listed tool if its free tier is genuinely usable, otherwise tell the user. Items marked UNVERIFIED come from general knowledge and must be checked on the official page before relying on them.

| Tool | Free usable? | Decision |
|---|---|---|
| JavaScript, TypeScript, React, Vite, HTML | Yes (open source) | USE |
| SQL, PostgreSQL | Yes (open source) | Schema written in SQL. D1 is SQLite dialect. Postgres only if Supabase is used |
| Python | Yes | Optional, for scripts |
| Webhooks, REST APIs | Yes | USE (Airtable REST, outbound webhook spec) |
| Claude Code | In use in this session | USE |
| Airtable (Free) | Limited: 1,000 API calls per workspace per month, 1,000 records per base (verified, docs/COST_VERIFICATION.md) | USE as a mirror only. D1 is the source of truth |
| Airtable Automations / Scripting | Free plan: 100 automation runs per month (verified). Scripting availability on Free UNVERIFIED | Optional extra only, not on the critical path |
| Supabase (Free) | Projects pause after 1 week inactive (verified), so risky for a lead store | Not selected as primary. Conditional |
| Vercel | UNVERIFIED. Hobby plan is believed to be non-commercial only | Not selected. Cloudflare is used for hosting. Check terms before using |
| n8n | Cloud is paid (verified reject). Self-host is free software but needs an always-on host, which the user cannot pay for | Not on the critical path. Optional: ship an exported workflow JSON that consumes the same webhook, runnable locally |
| Google Tag Manager (web) | Free (UNVERIFIED terms) | Possible, but the privacy plan avoids third-party tags on this funnel. Default off |
| Server-side GTM | Needs a hosting target that is not free (UNVERIFIED) | REJECT. The Worker acts as the server-side tracker |
| Meta Conversions API | Free to call, needs a Meta account | User chose to skip the account. Code built and disabled, verified against a local mock only |
| Slack | Free workspace, incoming webhooks believed free (UNVERIFIED) | Optional failure-alert channel if user provides a webhook URL |
| RedTrack, ExpertSender, CustomerLabs | Paid or no verified free tier | NOT USED. Tell user |
| Claude API, OpenAI API, LLM APIs | Paid per use | NOT USED. No paid AI APIs |
| OpenAI Codex | Not needed | NOT USED |

## Known tensions to keep visible
- Meta quality vs privacy: the assignment wants strong matching, but this is a disability-benefits funnel. Meta's Business Tools terms restrict health and financial data (docs/META_POLICY.md). Plan: generic events only, no hashed identifiers, tracking disabled until consented. Expect low match quality by design, and explain this trade-off in the note and the video.
- Meta account skipped by the user: we cannot show live Test Events evidence. State this plainly in the note.
- n8n replaced by a native Worker outbox with retries: justified by zero-cost and by not creating a single point of failure.
