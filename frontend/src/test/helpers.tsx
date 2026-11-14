import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, vi } from 'vitest';
import { EMAIL_STEP, QUESTIONS, resolveNext } from '@funnel/shared';
import type { AnswerMap, QuestionId } from '@funnel/shared';
import { App } from '../App';
import { bootstrap } from '../bootstrap';
import { uiConfig } from '../lib/config';
import { resetEventsForTests } from '../lib/events';
import { resetMetaForTests } from '../lib/meta';
import { resetStoreForTests } from '../lib/store';

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface Api {
  calls: FetchCall[];
  leads: () => FetchCall[];
  events: () => FetchCall[];
  /** Replies to POST /api/leads in order; the last entry repeats. Default: one 200. */
  leadReplies: Array<() => Response | Promise<Response>>;
  config: { meta: { enabled: boolean; pixel_id: string | null } };
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export function installApi(): Api {
  const api: Api = {
    calls: [],
    leads: () => api.calls.filter((c) => c.url === '/api/leads'),
    events: () => api.calls.filter((c) => c.url === '/api/events'),
    leadReplies: [],
    config: { meta: { enabled: false, pixel_id: null } },
  };
  let leadIndex = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const call: FetchCall = {
        url,
        method: init?.method ?? 'GET',
        headers,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      api.calls.push(call);
      if (url === '/api/config') return json(200, { ok: true, ...api.config, turnstile_site_key: null });
      if (url === '/api/events') return json(202, { ok: true });
      if (url === '/api/leads') {
        const key = headers['Idempotency-Key'] ?? '';
        const reply = api.leadReplies[Math.min(leadIndex, api.leadReplies.length - 1)];
        leadIndex++;
        if (reply) return reply();
        return json(200, { ok: true, result: 'accepted', event_id: `lead-${key}`, request_id: 'r1' });
      }
      return json(404, { ok: false });
    }),
  );
  return api;
}

export function setup(url = '/'): ReturnType<typeof userEvent.setup> {
  uiConfig.autoAdvanceMs = 0;
  uiConfig.resultDelayMs = 0;
  uiConfig.retryDelaysMs = [0, 0, 0];
  document.title = 'Get Started'; // what index.html sets; the app must never change it
  document.querySelectorAll('script[src]').forEach((n) => n.remove());
  resetStoreForTests();
  resetEventsForTests();
  resetMetaForTests();
  window.history.replaceState({ idx: 0 }, '', url);
  return userEvent.setup();
}

export function renderApp() {
  bootstrap();
  return render(<App />);
}

export async function currentQuestionId(): Promise<string> {
  const el = await screen.findByTestId('question');
  return el.getAttribute('data-question-id') ?? '';
}

/** Clicks an option on the question that is on screen and waits until the screen changes. */
export async function pick(user: ReturnType<typeof userEvent.setup>, value: string) {
  const before = window.location.pathname;
  await user.click(await screen.findByTestId(`option-${value}`));
  await waitFor(() => expect(window.location.pathname).not.toBe(before));
}

/** Preferred value per question for a "typical" path, else the first option. */
const PREFERRED: Partial<Record<QuestionId, string>> = {
  receiving_ben: 'none',
  page_sm72h5: 'gt_20_hours',
};

/** Answers every question until the email step; returns the answers given. */
export async function walkQuestions(
  user: ReturnType<typeof userEvent.setup>,
  choose: (id: QuestionId, values: string[]) => string = (id, values) => PREFERRED[id] ?? values[0]!,
): Promise<AnswerMap> {
  await user.click(await screen.findByTestId('start-yes'));
  const given: AnswerMap = {};
  for (let guard = 0; guard < 30; guard++) {
    if (window.location.pathname === '/email') break;
    const id = (await currentQuestionId()) as QuestionId;
    const q = QUESTIONS.find((x) => x.id === id)!;
    const value = choose(id, q.options.map((o) => o.value));
    await pick(user, value);
    const target = resolveNext(id, value, given);
    given[id] = value;
    if (target === EMAIL_STEP) break;
  }
  await screen.findByTestId('email-input');
  return given;
}

export async function submitEmail(user: ReturnType<typeof userEvent.setup>, email = 'ada@example.com') {
  await user.type(await screen.findByTestId('email-input'), email);
  await user.click(screen.getByTestId('email-submit'));
  await screen.findByTestId('contact-submit');
}

export async function reachContact(user: ReturnType<typeof userEvent.setup>) {
  const answers = await walkQuestions(user);
  await submitEmail(user);
  return answers;
}

export async function fillContact(user: ReturnType<typeof userEvent.setup>, phone = '5550100100') {
  await user.type(screen.getByTestId('first-name-input'), 'Ada');
  await user.type(screen.getByTestId('last-name-input'), 'Example');
  await user.type(screen.getByTestId('phone-input'), phone);
}
