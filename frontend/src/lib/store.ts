import { useSyncExternalStore } from 'react';
import { VARIANT_KEYS, START_SCREEN, isQuestionId, isValidOption } from '@funnel/shared';
import type { AnswerMap, LeadAttribution, QuestionId } from '@funnel/shared';
import { walkAnswers } from './flow';
import { uuid } from './uuid';

/**
 * One store. The session part is mirrored to sessionStorage under a single key; the contact part
 * (email, names, phone) lives in memory only. Nothing goes to localStorage, cookies, the URL or the title.
 */

const STORAGE_KEY = 'funnel.session.v1';

export interface SubmittedInfo {
  readonly firstName: string;
  readonly phoneDisplay: string;
  readonly sessionId: string;
  readonly variant: string;
  readonly eventId: string;
}

export interface AppState {
  readonly sessionId: string;
  readonly idempotencyKey: string;
  readonly startedAt: string;
  readonly variant: string;
  readonly ageThreshold: number;
  readonly startAnswer: 'yes' | 'no' | null;
  readonly answers: AnswerMap;
  readonly attribution: LeadAttribution;
  // memory only
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly phone: string;
  readonly emailServerError: string | null;
  readonly submitted: SubmittedInfo | null;
}

function fresh(): AppState {
  return {
    sessionId: uuid(),
    idempotencyKey: uuid(),
    startedAt: new Date().toISOString(),
    variant: 'default',
    ageThreshold: START_SCREEN.defaultAgeThreshold,
    startAnswer: null,
    answers: {},
    attribution: {},
    email: '',
    firstName: '',
    lastName: '',
    phone: '',
    emailServerError: null,
    submitted: null,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function load(): AppState {
  const base = fresh();
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const d = JSON.parse(raw) as Record<string, unknown> | null;
    if (d === null || typeof d !== 'object') return base;
    const answers: AnswerMap = {};
    if (d.answers && typeof d.answers === 'object') {
      for (const [k, v] of Object.entries(d.answers as Record<string, unknown>)) {
        if (isQuestionId(k) && typeof v === 'string' && isValidOption(k as QuestionId, v)) answers[k] = v;
      }
    }
    const attribution: Record<string, string> = {};
    if (d.attribution && typeof d.attribution === 'object') {
      for (const [k, v] of Object.entries(d.attribution as Record<string, unknown>)) {
        if (typeof v === 'string') attribution[k] = v.slice(0, 512);
      }
    }
    const age = d.ageThreshold;
    return {
      ...base,
      sessionId: typeof d.sessionId === 'string' && UUID_RE.test(d.sessionId) ? d.sessionId : base.sessionId,
      idempotencyKey:
        typeof d.idempotencyKey === 'string' && UUID_RE.test(d.idempotencyKey) ? d.idempotencyKey : base.idempotencyKey,
      startedAt:
        typeof d.startedAt === 'string' && !Number.isNaN(Date.parse(d.startedAt)) ? d.startedAt : base.startedAt,
      variant: typeof d.variant === 'string' && VARIANT_KEYS.includes(d.variant) ? d.variant : 'default',
      ageThreshold:
        typeof age === 'number' &&
        Number.isInteger(age) &&
        age >= START_SCREEN.minAgeThreshold &&
        age <= START_SCREEN.maxAgeThreshold
          ? age
          : base.ageThreshold,
      startAnswer: d.startAnswer === 'yes' || d.startAnswer === 'no' ? d.startAnswer : null,
      answers: walkAnswers(answers).answers,
      attribution: attribution as LeadAttribution,
    };
  } catch {
    return base;
  }
}

function save(s: AppState): void {
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sessionId: s.sessionId,
        idempotencyKey: s.idempotencyKey,
        startedAt: s.startedAt,
        variant: s.variant,
        ageThreshold: s.ageThreshold,
        startAnswer: s.startAnswer,
        answers: s.answers,
        attribution: s.attribution,
      }),
    );
  } catch {
    /* storage unavailable: the in-memory state still works for this page load */
  }
}

let state: AppState = load();
const listeners = new Set<() => void>();

export const getState = (): AppState => state;

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}

function emit(): void {
  listeners.forEach((l) => l());
}

export function patch(p: Partial<AppState>): void {
  state = { ...state, ...p };
  save(state);
  emit();
}

export function setStart(answer: 'yes' | 'no'): void {
  patch({ startAnswer: answer, startedAt: state.startAnswer === null ? new Date().toISOString() : state.startedAt });
}

/** Stores an answer and drops answers that no longer lie on the routed path. */
export function setAnswer(id: QuestionId, value: string): void {
  patch({ answers: walkAnswers({ ...state.answers, [id]: value }).answers });
}

export function rotateIdempotencyKey(): string {
  const key = uuid();
  patch({ idempotencyKey: key });
  return key;
}

/** After a 200: wipe the stored session and all contact data, keep only what the result screen shows. */
export function completeSubmission(info: SubmittedInfo): void {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  state = { ...fresh(), submitted: info };
  emit();
}

/** Test helper: forget everything and start from a clean store. */
export function resetStoreForTests(): void {
  try {
    window.sessionStorage.clear();
  } catch {
    /* ignore */
  }
  state = fresh();
  emit();
}

/** Test helper: re-read sessionStorage (simulates a page reload). */
export function reloadStoreForTests(): void {
  state = load();
  emit();
}
