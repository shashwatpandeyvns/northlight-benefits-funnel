import { API_ROUTES } from '@funnel/shared';
import type { PublicConfigResponse } from '@funnel/shared';

/**
 * Meta Pixel loader (docs/META_TRACKING_PLAN.md section 2). Ships disabled: nothing is loaded and
 * no third-party request is made unless GET /api/config says meta.enabled with a pixel id.
 * When enabled: autoConfig off, init without user data, PageView once, Lead once with eventID.
 * No other events, no parameters.
 */

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: unknown;
  loaded: boolean;
  version: string;
};

interface FbWindow {
  fbq?: Fbq;
  _fbq?: Fbq;
}

const PIXEL_ID_RE = /^\d{5,20}$/;
const PIXEL_SRC = 'https://connect.facebook.net/en_US/fbevents.js';

let ready: Promise<string | null> | null = null;
const leadSent = new Set<string>();

function installStub(): Fbq {
  const w = window as unknown as FbWindow;
  if (w.fbq) return w.fbq;
  const n = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod(...args);
    else n.queue.push(args);
  } as Fbq;
  n.push = n;
  n.loaded = true;
  n.version = '2.0';
  n.queue = [];
  w.fbq = n;
  w._fbq = n;
  return n;
}

async function readConfig(): Promise<string | null> {
  try {
    const res = await fetch(API_ROUTES.config, { credentials: 'omit' });
    if (!res.ok) return null;
    const cfg = (await res.json()) as Partial<PublicConfigResponse>;
    const id = cfg.meta?.pixel_id;
    if (cfg.meta?.enabled === true && typeof id === 'string' && PIXEL_ID_RE.test(id)) return id;
  } catch {
    /* config is best effort */
  }
  return null;
}

/** Fetches /api/config and, only if enabled, loads the Pixel. Safe to call more than once. */
export function initMeta(): Promise<string | null> {
  if (ready) return ready;
  ready = readConfig().then((pixelId) => {
    if (!pixelId) return null;
    try {
      const fbq = installStub();
      fbq('set', 'autoConfig', false, pixelId);
      fbq('init', pixelId);
      fbq('track', 'PageView');
      const script = document.createElement('script');
      script.async = true;
      script.src = PIXEL_SRC;
      document.head.appendChild(script);
      return pixelId;
    } catch {
      return null;
    }
  });
  return ready;
}

/** Browser half of the Lead event. Call only after the lead API answered 200. */
export async function trackLead(eventId: string): Promise<void> {
  try {
    const pixelId = await initMeta();
    if (!pixelId || leadSent.has(eventId)) return;
    leadSent.add(eventId);
    (window as unknown as FbWindow).fbq?.('track', 'Lead', {}, { eventID: eventId });
  } catch {
    /* never affects the funnel */
  }
}

export function resetMetaForTests(): void {
  ready = null;
  leadSent.clear();
  const w = window as unknown as FbWindow;
  delete w.fbq;
  delete w._fbq;
}
