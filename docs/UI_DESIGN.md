# UI_DESIGN

Status: implemented 2026-11-14 in `frontend/**`. The flow data, copy, consent text and API contracts in `shared/` are unchanged; this document covers only the presentation layer around them.

## 1. Goals and principles

The page has one job: help a stressed, often older visitor finish a short questionnaire with confidence, then leave a way to be contacted. Every design decision is checked against five principles.

1. **Calm over loud.** The reference shouts (saturated purple, all-caps buttons, emoji). Our audience is worried about money and health. We use a quiet, warm palette, generous whitespace and one clear action per screen.
2. **Honest trust.** Trust comes from clarity, not badges. We only state things that are true of this system: the connection is HTTPS, it is free to use, it takes about two minutes, we are not the SSA, answers are never sent to advertisers. No testimonials, counters, seals, press logos or "256-bit / never shared" claims (the reference says "never shared" while the consent text shares contact details with firms; we do not repeat that contradiction).
3. **Readable for 50+.** Body text 17 px, option labels 18 px, high-contrast ink on light surfaces, large targets (option cards at least 60 px tall, all controls at least 48 px), visible labels instead of placeholder-only fields.
4. **Momentum.** Each step tells the visitor where they are ("Question 4"), how it is going (microcopy by progress band) and what comes next. The 260 ms auto-advance shows the selected state first, so the tap feels acknowledged.
5. **Robust.** The UI survives no JavaScript (styled noscript), slow JavaScript (static skeleton in `index.html`), going offline (banner), a render crash (error screen), a failed submit (inline panel with retry, unchanged logic) and reduced-motion preferences.

## 2. Brand

- **Name:** "Northlight Benefits Guide". It is fixed by `BRAND_NAME` in `shared/` and is embedded in the consent and disclaimer text, so the visible brand must match it (a different display name would contradict the legal copy). It is neutral, original, and unrelated to the reference brand.
- **Idea:** a guiding light at dawn. A four-point north star over a horizon line. Calm, directional, not institutional.
- **Mark:** inline SVG, a rounded deep-teal tile with a warm amber star rising over a white horizon arc (`components/brand.tsx`). Also used as `public/favicon.svg`.
- **Wordmark:** "Northlight" in the display serif, "Benefits Guide" in small tracked capitals.
- **Voice:** plain, warm, second person, short sentences. No urgency tricks, no exclamation marks in our own copy (the shared headline copy is kept as is).
- **What we never use:** government seals, flags, eagles, SSA lettering styles, red-white-blue schemes, or wording like "official", "federal program", "apply now with the SSA".

## 3. Design tokens (`frontend/src/index.css`, Tailwind 4 `@theme`)

### Color (light only; all text pairs meet WCAG AA, most AAA)

| Token | Value | Use | Contrast |
|---|---|---|---|
| `ink` | `#14202b` | headings, body | 16.5:1 on white |
| `ink-2` | `#45525f` | secondary text | 7.6:1 on white, 6.9:1 on paper |
| `subtle` | `#5b6773` | meta, legal footer | 5.6:1 on white, 5.1:1 on paper |
| `paper` | `#f6f3ec` | page background (warm) | |
| `card` | `#ffffff` | cards, inputs | |
| `line` | `#e3ddd1` | decorative dividers | |
| `line-strong` | `#aab3bd` | option card borders | |
| `field` | `#7d8894` | input borders (non-text 3:1) | 3.6:1 on white |
| `brand` | `#0d5c63` | primary buttons, selected state | white on it 7.9:1 |
| `brand-strong` | `#08474d` | hover/pressed | |
| `brand-soft` | `#e2f0ef` | selected option background | ink on it 14.6:1 |
| `brand-tint` | `#f1f7f6` | quiet panels | |
| `aurora` | `#2a9d8f` | progress gradient end, illustration | decorative only |
| `dawn` | `#f2b544` | star, amount highlight underline | decorative only |
| `dawn-soft` | `#fdf1d8` | highlight panels | |
| `danger` | `#b3261e` | errors | 6.4:1 on white |
| `danger-soft` | `#fdeceb` | error panel | |
| `success` | `#1c7a45` | done states | 5.4:1 on white |
| `success-soft` | `#e5f3ea` | done panel | |
| focus ring | `#1d4ed8` | 3 px outline, 2 px offset | 6.7:1 on white |

### Type

No web fonts are downloaded (no third-party requests, zero font bytes).
- Display (headlines): `'Iowan Old Style', Charter, 'Sitka Heading', 'Sitka Text', Cambria, Georgia, 'Noto Serif', serif`. An editorial serif makes the page feel like a guide, not an ad.
- UI/body: `system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`.

| Role | Size | Weight / leading |
|---|---|---|
| Display (start H1) | `clamp(2.125rem, 1.5rem + 2.6vw, 3.5rem)` | 600 / 1.05 |
| H1 (question, email, contact) | `clamp(1.625rem, 1.3rem + 1.3vw, 2.25rem)` | 600 / 1.15 |
| Lead | 1.1875 to 1.3125 rem | 400 / 1.5 |
| Body | 1.0625 rem (17 px) | 400 / 1.55 |
| Option label | 1.125 rem (18 px) | 500, 600 when selected |
| Small | 0.9375 rem | |
| Legal / micro | 0.8125 to 0.875 rem, color `subtle` | 1.6 |

Inputs are 18 px so iOS never zooms on focus.

### Space, radius, elevation

- Spacing: Tailwind 4 px scale. Screen gutters 16 px (320 to 639 px), 24 px (640+). Content column 640 px for steps, 1120 px for the start screen.
- Radius: 10 px (inputs, small), 14 px (options, buttons), 20 px (cards), 28 px (hero card), pill.
- Elevation: `shadow-e1` resting card, `shadow-e2` hover / raised, `shadow-e3` hero card and primary button (teal-tinted).

### Motion

| Name | Duration / easing | Where |
|---|---|---|
| `step-in` | 280 ms, `cubic-bezier(.2,.7,.2,1)`, 10 px rise + fade | every screen mount (key changes per question) |
| `pop` | 220 ms spring-like | check mark on a selected option |
| progress | 450 ms ease-out on width | header bar |
| ring | linear, driven by elapsed time | result sequence |
| `draw` | 500 ms stroke-dashoffset | success check |

`prefers-reduced-motion: reduce` disables all of the above (durations collapse to 0.01 ms; the result sequence still runs its timer, without animation). There are no exit animations, so the DOM never holds two screens at once (keeps test selectors unique and focus predictable).

## 4. Component inventory

| Component | File | Notes |
|---|---|---|
| `Shell` | `components/ui.tsx` | skip link, sticky header, optional progress row, offline banner, `main#main`, footer |
| `BrandMark`, `Wordmark`, `HeroArt`, `DoneArt` | `components/brand.tsx` | inline SVG, `aria-hidden` |
| `Icon` set | `components/icons.tsx` | 18 stroke icons as inline SVG paths, no library |
| `StepMeter` (progress) | `components/ui.tsx` | `role=progressbar`, `data-testid=progress`, label + microcopy |
| `BackButton` | `components/ui.tsx` | `data-testid=back`, 48 px target, chevron |
| `OptionCard` | `screens/QuestionScreen.tsx` | `aria-pressed`, radio dot to check pop, arrow-key roving |
| `ChoiceTile` | `screens/StartScreen.tsx` | YES / NO tiles with icon badges |
| `TextField` | `components/ui.tsx` | visible label, leading icon, optional prefix (+1), valid tick, error, help, `aria-describedby` |
| `FieldError` | `components/ui.tsx` | `role=alert`, icon plus exact shared message text |
| `PrimaryButton` classes | `components/ui.tsx` | 56 px, teal, arrow icon, spinner while pending |
| `TrustList` / `TrustLine` | `components/ui.tsx` | only true statements (section 1) |
| `CheckingSequence` | `screens/ResultScreen.tsx` | ring + three steps + live status line |
| `ErrorBoundary` | `components/ErrorBoundary.tsx` | render crash fallback with reload |
| Offline banner | `components/ui.tsx` + `lib/online.ts` | `role=status` |
| Email typo hint | `lib/emailSuggest.ts` | "Did you mean ...@gmail.com?" one-tap fix, never blocks |
| Skeleton / noscript | `index.html` | static app shell until the bundle mounts |

## 5. Screen-by-screen spec

### Start (`/`)
- Mobile order: eyebrow pill ("Free benefits check"), H1 headline (exact shared text, the only H1), description with the amount emphasised and an asterisk tying it to the footnote, prompt line, question card (age question + YES/NO tiles), trust list, "How it works" (3 steps), footer.
- Desktop (1024+): two columns. Left: eyebrow, H1, description, prompt, trust list. Right: the question card with a small dawn illustration on top. "How it works" runs full width below.
- YES and NO both go to question 1, as in the reference. Tiles are 128 px tall, icon badge (check on mint, cross on rose), label in caps.
- "How it works" copy is literally what happens: answer questions, share contact details, a disability firm or partner may contact you (matches the consent text).

### Question (`/q/<n>`)
- Sticky header with brand and "Secure form" (lock). Under it the step meter: "Question N" (N = position in the visitor's own path, never "of 22", because branching makes the total vary) and a motivation line by progress band: under 35% "Just a few quick questions", under 60% "Nice, you're making progress", under 85% "More than halfway there", else "Almost done". Bar never moves backwards (existing `questionProgress`).
- Back button above the heading; H1 question; optional help text (only `conditionstart` has one); option cards stacked; reassurance line "Your answers are never shared with advertisers" (true: answers are stored in D1 only, Meta gets generic events only).
- Selecting: card fills `brand-soft`, border goes teal, radio becomes a filled check that pops; 260 ms later the next screen rises in. Clicking another option inside the window switches the choice (unchanged logic).
- Keyboard: Tab into the group, Up/Down/Left/Right/Home/End move between options, Enter/Space choose. Focus moves to the H1 on every step (screen readers announce the question). Page scroll resets to the top on every route change (long lists such as the 9 hearing months no longer leave the next question scrolled off).

### Email (`/email`)
- Step meter "Your results" / "2 short steps left". Success chip "Answers complete", H1 (exact shared heading), subheading, a card with the shared prompt as the field label, mail icon, 18 px input, primary button "Send My Results" with arrow.
- Validation unchanged (shared `normalizeEmail`, messages exact). On error, focus returns to the input; the message has an icon and `role=alert`.
- Typo hint for common domains (gmial.com, hotmial.com, yahooo.com ...) shown under the field as a button; one tap fixes the address. It never blocks submission.
- "*Not available to California residents" kept, plus a lock line "Sent over an encrypted connection".

### Contact (`/contact`)
- Step meter "Final step". H1 (exact shared heading). First and last name side by side from 640 px; phone with a fixed "+1" prefix (the form is US only) and the shared help text. Each field shows a green tick once it is valid (positive inline validation); blur still reports only empty fields, format errors wait for submit (unchanged).
- On submit with errors, focus goes to the first invalid field.
- Consent text (exact registry text, `data-testid=consent-text`) sits directly above the button in a bordered panel at 14 px `ink-2` (the reference uses pale grey 12 px below the button). Placing it before the action makes it conspicuous; its wording and version are unchanged.
- Submit pending: spinner + "Sending..."; the Back button is disabled. Submit error panel: same test ids and retry logic, restyled with an icon and plain-language copy.

### Result (`/result`)
- Checking sequence (about 3.6 s, `uiConfig.resultDelayMs`): a ring fills 0 to 100% while three steps tick: "Answers received" (true, the server returned 200), "Checking your responses", "Preparing your next steps". A visually hidden live line announces each step once.
- Done: success illustration, H1 "Thank you, {first name}. We got your information." (unchanged), the existing paragraph with the formatted phone, a "What happens next" card (keep your phone nearby; have work history and doctor details handy; ask how they work and what it costs before agreeing to anything) and the existing "not a decision on any benefit" note as an info callout. Focus moves to the H1 when the state flips. No `tel:` link, no rep persona, no invented numbers.

### Privacy / Terms (`/privacy`, `/terms`)
- Back button, the single `role=note` DRAFT badge (unchanged text), H1, an honest intro, an outline of the sections the final policy will contain, and the "must be replaced before real visitors" warning in a callout.

### States
- **Unknown URL:** still redirects to `/` (deliberate: paid traffic with a mangled URL should land on the start, not a dead end; the existing guards and tests rely on it).
- **Render error:** `ErrorBoundary` shows the brand, "Something went wrong on our side", reassurance that answers in this tab are kept, and a reload button.
- **Offline:** banner under the header, "You're offline. Your answers are kept in this tab. Reconnect to continue." Disappears on `online`.
- **Loading:** static skeleton (header, title bars, three option bars) inside `#root` in `index.html`; React replaces it on mount.
- **No JavaScript:** styled noscript panel.

## 6. Accessibility

- Landmarks: `header`, `main#main` (skip link target), `footer` with `nav[aria-label=Legal]`. One H1 per screen.
- Focus: the H1 receives focus on every screen mount (`tabIndex=-1`, no visible ring on it, by design; interactive elements keep a 3 px ring). Result moves focus when it flips to done. Forms move focus to the first invalid field.
- Errors: `aria-invalid`, `aria-describedby` linking error and help, `role=alert` on each message, submit panel `role=alert`.
- Live regions: offline banner `role=status`; result step line `aria-live=polite`.
- Targets: 48 px minimum, option cards 60 px+, YES/NO tiles 128 px.
- Colour is never the only signal: selected options also get a check icon and bold label; errors have an icon and text; valid fields have a tick plus `aria-invalid` cleared.
- Motion respects `prefers-reduced-motion`.
- Axe (WCAG 2.1 A/AA) runs on every screen type in `tests/e2e/a11y.spec.ts`.

## 7. Deliberate differences from the reference, and why

| Reference | Ours | Why |
|---|---|---|
| Saturated purple header, all-caps purple buttons | Warm paper, deep teal, serif headlines | Calm and credible for a health/money decision; distinct identity |
| Progress bar fixed at the bottom, no label | Sticky top meter with "Question N" and microcopy | Visible while scrolling long lists; tells people where they are without promising a fake total |
| No Back button | Back on every step | Fixes a known reference defect; lowers anxiety |
| Solid filled option buttons, no selected state | White cards, radio to check, selected fill | Clear affordance and feedback during the 260 ms window |
| Placeholder-only fields with icons | Visible labels plus icons, +1 prefix, valid ticks | Labels survive typing; better for older visitors and screen readers |
| Consent in pale 12 px grey under the button, wrong button name | 14 px readable panel above the button, correct name (shared text) | Conspicuous disclosure; honesty |
| "256-bit encrypted, your data is never shared", rep persona "Daniel M. is ready for your call" | Only true statements; no persona | Truthfulness constraint; the reference claim conflicts with its own consent text |
| 5 s overlay then a blank page | 3.6 s checking sequence then a real next-steps screen | The reference outcome depends on GTM and renders blank without it |
| Disclaimer only on the start screen | Disclaimer and footnote in the footer of every screen | Required disclosure on every screen (SECURITY_PRIVACY section 6) |

## 8. Constraints honoured

- No third-party fonts, scripts, images or CDNs; all art is inline SVG; favicon is a local SVG.
- No new runtime dependencies. JS budget 150 kB gzip.
- Shared copy, flow, consent text and versioning, submit/idempotency/retry, attribution, Meta gating untouched.
- Existing test hooks (`data-testid`, roles, labels) preserved.
- Not done: dark mode (optional in the brief; light surfaces only), a 404 page (see States).

## 9. Verification and screenshots

- `docs/ui-screenshots/before/` (390 and 1280 px) and `docs/ui-screenshots/after/` (320, 390 and 1280 px), captured with `node frontend/tools/capture-screens.mjs <dir>` after `npm run build`. The tool serves `frontend/dist` locally, mocks `/api/*` in the browser and uses synthetic data only. Full-page captures of scrolled screens can show the sticky header stitched mid-page; that is a capture artefact, not a layout bug.
- Found and fixed while reviewing the captures: the result ring was invisible (a CSS `stroke` overrode the SVG gradient), the serif's old-style figures made "50" and "38%" look small, and at 320 px the phone value was clipped (the field now shows only the "+1" prefix, without the phone icon).
