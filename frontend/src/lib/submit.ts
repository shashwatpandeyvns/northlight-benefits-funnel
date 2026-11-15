import {
  API_ROUTES,
  FUNNEL_ID,
  FUNNEL_VERSION,
  IDEMPOTENCY_HEADER,
  currentConsent,
  eventIdFromIdempotencyKey,
  normalizeContact,
} from '@funnel/shared';
import type { ApiErrorResponse, LeadAcceptedResponse, LeadSubmission } from '@funnel/shared';
import { currentAttribution } from './attribution';
import { uiConfig } from './config';
import { walkAnswers } from './flow';
import type { AppState } from './store';

export type SubmitResult =
  | { readonly kind: 'ok'; readonly eventId: string }
  | { readonly kind: 'invalid'; readonly fields: Record<string, string>; readonly code: string }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'failed'; readonly status: number; readonly code?: string; readonly retryAfterSeconds?: number };

/** Retry-After as seconds (delta-seconds or HTTP-date); null when absent or unusable. */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | null {
  if (value === null || value === undefined) return null;
  const v = value.trim();
  if (v === '') return null;
  if (/^\d+$/.test(v)) return Number.parseInt(v, 10);
  const at = Date.parse(v);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

export interface SubmitFailureMessage {
  readonly kind: 'rate_limited' | 'network';
  readonly title: string;
  readonly detail: string;
}

function waitPhrase(seconds: number): string {
  if (seconds < 60) return seconds <= 1 ? 'a moment' : `about ${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? 'about a minute' : `about ${minutes} minutes`;
}

/** Text for the submit failure panel. A 429 gets its own wording; everything else keeps the connection message. */
export function submitFailureMessage(result: SubmitResult | null): SubmitFailureMessage {
  if (result?.kind === 'failed' && result.status === 429) {
    const wait = result.retryAfterSeconds !== undefined ? waitPhrase(result.retryAfterSeconds) : 'a few minutes';
    return {
      kind: 'rate_limited',
      title: 'Too many attempts right now.',
      detail: `Please wait ${wait} and try again. Your answers are still here.`,
    };
  }
  return {
    kind: 'network',
    title: 'We could not send your information.',
    detail: 'Check your connection and try again. Your answers are still here.',
  };
}

/** Body of POST /api/leads (leadSubmissionSchema). Contact values are the normalized ones. */
export function buildLeadBody(s: AppState): LeadSubmission {
  const c = normalizeContact({ email: s.email, first_name: s.firstName, last_name: s.lastName, phone: s.phone });
  const consent = currentConsent('contact_tcpa');
  const { path, answers } = walkAnswers(s.answers);
  return {
    funnel_id: FUNNEL_ID,
    funnel_version: FUNNEL_VERSION,
    variant: s.variant,
    start: { answer: s.startAnswer ?? 'yes', age_threshold: s.ageThreshold },
    answers: path.map((id) => ({ question_id: id, value: answers[id] ?? '' })),
    contact: { email: c.email, first_name: c.first_name, last_name: c.last_name, phone: c.phone_e164 },
    consents: [{ type: consent.type, granted: true, text_version: consent.version }],
    attribution: currentAttribution(),
    client: {
      started_at: s.startedAt,
      submitted_at: new Date().toISOString(),
      page_url: `${window.location.origin}${window.location.pathname}`,
    },
    hp: '',
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function readJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/**
 * Sends the lead. 5xx, 429 and network errors are retried up to 3 times with the SAME key.
 * Returns only after the request settled; the caller shows the result screen after `ok`.
 */
export async function submitLead(body: LeadSubmission, key: string, hp = ''): Promise<SubmitResult> {
  const payload = JSON.stringify({ ...body, hp });
  const delays = uiConfig.retryDelaysMs;
  let last: SubmitResult = { kind: 'failed', status: 0 };

  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (attempt > 0) await sleep(delays[attempt - 1] ?? 0);
    let res: Response;
    try {
      res = await fetch(API_ROUTES.leads, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [IDEMPOTENCY_HEADER]: key },
        body: payload,
        credentials: 'omit',
      });
    } catch {
      last = { kind: 'failed', status: 0 };
      continue;
    }

    if (res.status === 200) {
      const ok = await readJson<LeadAcceptedResponse>(res);
      return { kind: 'ok', eventId: ok?.event_id ?? eventIdFromIdempotencyKey(key) };
    }

    const err = await readJson<ApiErrorResponse>(res);
    const code = err?.error?.code;
    if (res.status === 422) return { kind: 'invalid', fields: err?.error?.fields ?? {}, code: code ?? 'VALIDATION_FAILED' };
    if (res.status === 409 && code === 'IDEMPOTENCY_CONFLICT') return { kind: 'conflict' };
    const retryAfter = res.status === 429 ? parseRetryAfter(res.headers.get('Retry-After')) : null;
    last = {
      kind: 'failed',
      status: res.status,
      ...(code ? { code } : {}),
      ...(retryAfter !== null ? { retryAfterSeconds: retryAfter } : {}),
    };
    if (res.status === 429 || res.status >= 500) continue;
    return last;
  }
  return last;
}
