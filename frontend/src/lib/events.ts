import { API_ROUTES, FUNNEL_ID, FUNNEL_VERSION, getQuestion, isQuestionId } from '@funnel/shared';
import type { FunnelEvent, FunnelEventName, FunnelEventsBatch, StepKey } from '@funnel/shared';
import { uiConfig } from './config';
import { getState } from './store';

/** First-party funnel analytics. Best effort, batched, keepalive. Never carries answer values. */

interface Queued {
  readonly sessionId: string;
  readonly variant: string;
  readonly event: FunnelEvent;
}

const MAX_BATCH = 20;
let queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let lastKey = '';
let lastAt = 0;
let listening = false;

function stepIndex(step: StepKey): number {
  if (step === 'start') return 0;
  if (step === 'email') return 23;
  if (step === 'contact') return 24;
  if (step === 'result') return 25;
  return isQuestionId(step) ? getQuestion(step).order : 0;
}

export function track(
  name: FunnelEventName,
  step?: StepKey,
  override?: { sessionId: string; variant: string },
): void {
  try {
    const key = `${name}:${step ?? ''}`;
    const now = Date.now();
    // Collapses the double effect run of React StrictMode; real repeats are never this close.
    if (key === lastKey && now - lastAt < 250) return;
    lastKey = key;
    lastAt = now;

    const s = getState();
    const event: FunnelEvent = {
      name,
      at: new Date(now).toISOString(),
      ...(step ? { step_key: step, step_index: stepIndex(step) } : {}),
    };
    queue.push({ sessionId: override?.sessionId ?? s.sessionId, variant: override?.variant ?? s.variant, event });
    if (queue.length >= MAX_BATCH) flushEvents();
    else if (timer === null) timer = setTimeout(flushEvents, uiConfig.eventFlushMs);
  } catch {
    /* analytics must never affect the funnel */
  }
}

export function flushEvents(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  const items = queue;
  queue = [];
  let i = 0;
  while (i < items.length) {
    const first = items[i]!;
    const events: FunnelEvent[] = [];
    while (
      i < items.length &&
      events.length < MAX_BATCH &&
      items[i]!.sessionId === first.sessionId &&
      items[i]!.variant === first.variant
    ) {
      events.push(items[i]!.event);
      i++;
    }
    const body: FunnelEventsBatch = {
      session_id: first.sessionId,
      funnel_id: FUNNEL_ID,
      funnel_version: FUNNEL_VERSION,
      variant: first.variant,
      events,
    };
    try {
      fetch(API_ROUTES.events, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
        credentials: 'omit',
      }).catch(() => undefined);
    } catch {
      /* ignore */
    }
  }
}

export function initEvents(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('pagehide', flushEvents);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushEvents();
  });
}

export function resetEventsForTests(): void {
  queue = [];
  lastKey = '';
  lastAt = 0;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}
