import { HEADLINE_VARIANTS, START_SCREEN, findHeadlineVariant, parseAgeThreshold } from '@funnel/shared';
import type { LeadAttribution } from '@funnel/shared';
import { getState, patch } from './store';

const MAX = 512;
const PASSTHROUGH = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid'] as const;

function clean(value: string | null | undefined): string | null {
  if (!value) return null;
  // eslint-disable-next-line no-control-regex
  const v = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX);
  return v === '' ? null : v;
}

function cookie(name: string): string | null {
  try {
    for (const part of document.cookie.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === name) return clean(decodeURIComponent(rest.join('=')));
    }
  } catch {
    /* ignore */
  }
  return null;
}

function ageFromVariantText(text: string): number | null {
  const m = /\b(\d{2})\b/.exec(text);
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 10);
  return n >= START_SCREEN.minAgeThreshold && n <= START_SCREEN.maxAgeThreshold ? n : null;
}

/**
 * First load only: read campaign parameters, remember them in the session, then strip the query
 * string so nothing downstream (Pixel, screenshots, referrers) sees them. Writes no cookie.
 */
export function captureAttribution(): void {
  const search = window.location.search;
  const s = getState();
  const attribution: Record<string, string | null> = { ...s.attribution };

  if (!attribution.landing_url) {
    attribution.landing_url = clean(`${window.location.origin}${window.location.pathname}`);
  }
  if (!attribution.referrer) attribution.referrer = clean(document.referrer);

  let variant = s.variant;
  let ageThreshold = s.ageThreshold;

  if (search !== '') {
    const q = new URLSearchParams(search);
    for (const key of PASSTHROUGH) {
      const v = clean(q.get(key));
      if (v) attribution[key] = v;
    }
    const fbclid = clean(q.get('fbclid'));
    if (fbclid && !cookie('_fbc')) attribution.fbc = `fb.1.${Date.now()}.${fbclid}`.slice(0, MAX);

    if (q.has('p')) {
      const found = findHeadlineVariant(q.get('p'));
      variant = found ? found.key : 'default';
      ageThreshold = (found && ageFromVariantText(found.optinQuestion)) || parseAgeThreshold(q.get('f'));
    } else if (q.has('f')) {
      ageThreshold = parseAgeThreshold(q.get('f'));
    }
    // Remove the query string (keep path and hash).
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.hash}`);
  }

  patch({ attribution: attribution as LeadAttribution, variant, ageThreshold });
}

/** Attribution as sent with the lead: stored values plus the Meta browser cookies as they are at submit time. */
export function currentAttribution(): LeadAttribution {
  const a = getState().attribution;
  return { ...a, fbp: cookie('_fbp') ?? a.fbp ?? null, fbc: cookie('_fbc') ?? a.fbc ?? null };
}

export function variantFor(key: string) {
  return HEADLINE_VARIANTS.find((v) => v.key === key) ?? null;
}
