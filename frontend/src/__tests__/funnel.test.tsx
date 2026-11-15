import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  CONTACT_SUBMIT_LABEL,
  EMAIL_ERRORS,
  EMAIL_STEP_COPY,
  EMAIL_STEP,
  PHONE_ERRORS,
  NAME_ERRORS,
  QUESTIONS,
  START_SCREEN,
  currentConsent,
  findHeadlineVariant,
  funnelEventsBatchSchema,
  leadSubmissionSchema,
  progressPercent,
  resolveNext,
  startQuestionText,
} from '@funnel/shared';
import type { AnswerMap, QuestionId } from '@funnel/shared';
import { uiConfig } from '../lib/config';
import { pathForTarget } from '../lib/flow';
import { guardRedirect } from '../lib/guards';
import type { AppState } from '../lib/store';
import { parseRetryAfter, submitFailureMessage } from '../lib/submit';
import { flushEvents } from '../lib/events';
import { questionProgress } from '../screens/QuestionScreen';
import {
  currentQuestionId,
  fillContact,
  installApi,
  json,
  pick,
  reachContact,
  renderApp,
  setup,
  submitEmail,
  walkQuestions,
} from '../test/helpers';

describe('full walk', () => {
  it('walks start to result, posts one valid lead, clears storage', async () => {
    const api = installApi();
    const user = setup('/');
    renderApp();

    expect(document.title).toBe('Get Started');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(START_SCREEN.defaultHeadline);
    expect(screen.getByText(startQuestionText(40))).toBeInTheDocument();

    const percents: number[] = [];
    await user.click(screen.getByTestId('start-yes'));
    for (let i = 0; i < 30 && window.location.pathname !== '/email'; i++) {
      const id = (await currentQuestionId()) as QuestionId;
      percents.push(Number(screen.getByTestId('progress').getAttribute('aria-valuenow')));
      const q = QUESTIONS.find((x) => x.id === id)!;
      await pick(user, id === 'receiving_ben' ? 'none' : id === 'page_sm72h5' ? 'gt_20_hours' : q.options[0]!.value);
    }
    expect(percents.length).toBeGreaterThan(8);
    for (let i = 1; i < percents.length; i++) expect(percents[i]!).toBeGreaterThanOrEqual(percents[i - 1]!);

    expect(window.location.pathname).toBe('/email');
    expect(document.title).toBe('Get Started');
    await submitEmail(user, ' Ada@Example.com ');
    expect(window.location.pathname).toBe('/contact');
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));

    await screen.findByTestId('result');
    expect(window.location.pathname).toBe('/result');
    expect(document.title).toBe('Get Started');
    await waitFor(() => expect(screen.getByTestId('result').getAttribute('data-state')).toBe('done'));
    expect(screen.queryByRole('link', { name: /tel:/i })).toBeNull();
    expect(document.querySelector('a[href^="tel:"]')).toBeNull();

    expect(api.leads()).toHaveLength(1);
    const call = api.leads()[0]!;
    expect(call.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    const parsed = leadSubmissionSchema.safeParse(call.body);
    expect(parsed.success).toBe(true);
    const body = call.body as { contact: Record<string, string>; answers: unknown[]; consents: unknown[]; hp: string };
    expect(body.contact).toEqual({
      email: 'ada@example.com',
      first_name: 'Ada',
      last_name: 'Example',
      phone: '+15550100100',
    });
    expect(body.consents).toEqual([
      { type: 'contact_tcpa', granted: true, text_version: currentConsent('contact_tcpa').version },
    ]);
    expect(body.hp).toBe('');

    // session is wiped, nothing in localStorage or cookies, query string never used
    expect(window.sessionStorage.length).toBe(0);
    expect(window.localStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('shows no answers or contact data in the URL or title at any step', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await reachContact(user);
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    expect(document.title).toBe('Get Started');
    expect(window.location.href).not.toMatch(/example|555|ada/i);
  });
});

describe('conditional step (question 6)', () => {
  const run = async (q2: string) => {
    installApi();
    const user = setup('/');
    renderApp();
    await user.click(await screen.findByTestId('start-yes'));
    await pick(user, 'none');
    await pick(user, q2);
    // lastworked appears only for not_working
    if (q2 === 'not_working') {
      expect(await currentQuestionId()).toBe('lastworked');
      await pick(user, 'within_4_months');
    }
    // fiveyearwork: pick a long history to skip the assets question
    expect(await currentQuestionId()).toBe('fiveyearwork');
    await pick(user, 'gt_6_years');
    expect(await currentQuestionId()).toBe('outofwork');
    await pick(user, 'yes');
    return currentQuestionId();
  };

  it('outofwork=yes after "not working" leads to the condition-start question', async () => {
    expect(await run('not_working')).toBe('conditionstart');
  });
  it('outofwork=yes after 20 hours or less skips it', async () => {
    expect(await run('lte_20_hours')).toBe('visit');
  });
  it('outofwork=yes after more than 20 hours skips it', async () => {
    expect(await run('gt_20_hours')).toBe('visit');
  });
});

describe('progress', () => {
  it('every routing edge moves to a later question, so the bar cannot go backwards', () => {
    const contexts: AnswerMap[] = [{}, { page_sm72h5: 'not_working' }, { page_sm72h5: 'gt_20_hours' }];
    for (const q of QUESTIONS) {
      for (const o of q.options) {
        for (const earlier of contexts) {
          const next = resolveNext(q.id, o.value, earlier);
          if (next === EMAIL_STEP) continue;
          const to = QUESTIONS.find((x) => x.id === next)!;
          expect(to.order).toBeGreaterThan(q.order);
          expect(progressPercent(next)).toBeGreaterThanOrEqual(progressPercent(q.id));
        }
      }
    }
  });

  it('shown progress is never below an earlier answered question', () => {
    const path: QuestionId[] = ['receiving_ben', 'page_sm72h5', 'lastworked'];
    expect(questionProgress('fiveyearwork', path)).toBeGreaterThanOrEqual(progressPercent('lastworked'));
  });
});

describe('email step', () => {
  it('shows required and invalid errors and clears them on typing', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await walkQuestions(user);

    await user.click(screen.getByTestId('email-submit'));
    expect(screen.getByTestId('email-error').textContent).toBe(EMAIL_ERRORS.required);

    await user.type(screen.getByTestId('email-input'), 'not-an-email');
    expect(screen.queryByTestId('email-error')).toBeNull();
    await user.click(screen.getByTestId('email-submit'));
    expect(screen.getByTestId('email-error').textContent).toBe(EMAIL_ERRORS.invalid);
    expect(window.location.pathname).toBe('/email');

    await user.type(screen.getByTestId('email-input'), 'x');
    expect(screen.queryByTestId('email-error')).toBeNull();
    expect(screen.getByText(EMAIL_STEP_COPY.heading)).toBeInTheDocument();
  });
});

describe('contact step', () => {
  it('reports required errors on submit and on blur', async () => {
    const api = installApi();
    const user = setup('/');
    renderApp();
    await reachContact(user);

    await user.click(screen.getByTestId('first-name-input'));
    await user.tab();
    expect(screen.getByTestId('first-name-error').textContent).toBe(NAME_ERRORS.required);
    await user.type(screen.getByTestId('first-name-input'), 'A');
    expect(screen.queryByTestId('first-name-error')).toBeNull();

    await user.click(screen.getByTestId('contact-submit'));
    expect(screen.queryByTestId('first-name-error')).toBeNull();
    expect(screen.getByTestId('last-name-error').textContent).toBe(NAME_ERRORS.required);
    expect(screen.getByTestId('phone-error').textContent).toBe(PHONE_ERRORS.required);
    expect(api.leads()).toHaveLength(0);
  });

  it('rejects 25550100100 and keeps all eleven digits visible', async () => {
    const api = installApi();
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user, '25550100100');
    expect(screen.getByTestId<HTMLInputElement>('phone-input').value).toBe('25550100100');
    await user.click(screen.getByTestId('contact-submit'));
    expect(screen.getByTestId('phone-error').textContent).toBe(PHONE_ERRORS.invalid);
    expect(screen.getByTestId<HTMLInputElement>('phone-input').value).toBe('25550100100');
    expect(api.leads()).toHaveLength(0);
  });

  it('formats a valid phone while typing', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await user.type(screen.getByTestId('phone-input'), '5550100100');
    expect(screen.getByTestId<HTMLInputElement>('phone-input').value).toBe('(555) 010-0100');
  });

  it('renders the registry consent text next to the submit button', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await reachContact(user);
    expect(screen.getByTestId('consent-text').textContent).toBe(currentConsent('contact_tcpa').text);
    expect(screen.getByTestId('contact-submit').textContent).toBe(CONTACT_SUBMIT_LABEL);
  });
});

describe('submit', () => {
  it('retries 5xx with one idempotency key, then offers Retry that reuses it', async () => {
    const api = installApi();
    api.leadReplies = [
      ...Array.from({ length: 4 }, () => () => json(503, { ok: false, error: { code: 'STORAGE_UNAVAILABLE', message: 'x' }, request_id: 'r' })),
      () => json(200, { ok: true, result: 'accepted', event_id: 'lead-ignored', request_id: 'r' }),
    ];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));

    await screen.findByTestId('submit-error');
    expect(api.leads()).toHaveLength(4); // 1 try + 3 retries
    expect(window.location.pathname).toBe('/contact');
    expect(screen.getByTestId('contact-submit')).not.toBeDisabled();

    await user.click(screen.getByTestId('submit-retry'));
    await screen.findByTestId('result');
    expect(api.leads()).toHaveLength(5);
    const keys = new Set(api.leads().map((c) => c.headers['Idempotency-Key']));
    expect(keys.size).toBe(1);
  });

  it('a persistent 429 shows the too-many-attempts message with the Retry-After wait', async () => {
    const api = installApi();
    api.leadReplies = [
      () => json(429, { ok: false, error: { code: 'RATE_LIMITED', message: 'x' }, request_id: 'r' }, { 'Retry-After': '120' }),
    ];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    const panel = await screen.findByTestId('submit-error');
    expect(panel).toHaveAttribute('data-kind', 'rate_limited');
    expect(panel.textContent).toContain('Too many attempts');
    expect(panel.textContent).toContain('about 2 minutes');
    expect(panel.textContent).not.toContain('Check your connection');
  });

  it('a persistent network error keeps the connection message', async () => {
    const api = installApi();
    api.leadReplies = [() => Promise.reject(new TypeError('network'))];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    const panel = await screen.findByTestId('submit-error');
    expect(panel).toHaveAttribute('data-kind', 'network');
    expect(panel.textContent).toContain('Check your connection');
  });

  it('maps failures to messages and parses Retry-After', () => {
    expect(parseRetryAfter('30')).toBe(30);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('soon')).toBeNull();
    expect(parseRetryAfter(new Date(1_000_000 + 90_000).toUTCString(), 1_000_000)).toBe(90);
    expect(submitFailureMessage({ kind: 'failed', status: 429 }).detail).toContain('a few minutes');
    expect(submitFailureMessage({ kind: 'failed', status: 429, retryAfterSeconds: 45 }).detail).toContain('about 45 seconds');
    expect(submitFailureMessage({ kind: 'failed', status: 429, retryAfterSeconds: 60 }).detail).toContain('about a minute');
    expect(submitFailureMessage({ kind: 'failed', status: 0 }).kind).toBe('network');
    expect(submitFailureMessage({ kind: 'failed', status: 503 }).kind).toBe('network');
  });

  it('retries a network error and a 429, then succeeds', async () => {
    const api = installApi();
    api.leadReplies = [
      () => Promise.reject(new TypeError('network')),
      () => json(429, { ok: false, error: { code: 'RATE_LIMITED', message: 'x' }, request_id: 'r' }),
      () => json(200, { ok: true, result: 'accepted', event_id: 'lead-z', request_id: 'r' }),
    ];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    await screen.findByTestId('result');
    expect(api.leads()).toHaveLength(3);
  });

  it('disables the button and shows a spinner while pending, and sends once on double click', async () => {
    const api = installApi();
    let release: () => void = () => undefined;
    api.leadReplies = [
      () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json(200, { ok: true, result: 'accepted', event_id: 'lead-p', request_id: 'r' }));
        }),
    ];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.dblClick(screen.getByTestId('contact-submit'));
    await waitFor(() => expect(screen.getByTestId('contact-submit')).toBeDisabled());
    expect(window.location.pathname).toBe('/contact');
    expect(api.leads()).toHaveLength(1);
    await act(async () => release());
    await screen.findByTestId('result');
    expect(api.leads()).toHaveLength(1);
  });

  it('shows server field errors on 422 and stays on the contact step', async () => {
    const api = installApi();
    api.leadReplies = [
      () =>
        json(422, {
          ok: false,
          error: {
            code: 'VALIDATION_FAILED',
            message: 'bad',
            fields: { 'contact.phone': PHONE_ERRORS.invalid, 'contact.first_name': NAME_ERRORS.tooLong },
          },
          request_id: 'r',
        }),
    ];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    await waitFor(() => expect(screen.getByTestId('phone-error').textContent).toBe(PHONE_ERRORS.invalid));
    expect(screen.getByTestId('first-name-error').textContent).toBe(NAME_ERRORS.tooLong);
    expect(api.leads()).toHaveLength(1); // 422 is not retried
    expect(window.location.pathname).toBe('/contact');
  });

  it('never navigates to the result before a 200', async () => {
    const api = installApi();
    api.leadReplies = [() => json(400, { ok: false, error: { code: 'INVALID_JSON', message: 'x' }, request_id: 'r' })];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    await screen.findByTestId('submit-error');
    expect(screen.queryByTestId('result')).toBeNull();
    expect(window.location.pathname).toBe('/contact');
  });
});

describe('guards', () => {
  it.each(['/q/1', '/q/3', '/q/22', '/email', '/contact', '/result', '/nope', '/q/99'])(
    'redirects %s to / without state',
    async (path) => {
      installApi();
      setup(path);
      renderApp();
      await screen.findByTestId('start-yes');
      expect(window.location.pathname).toBe('/');
    },
  );

  it('redirects a question that is not yet reachable', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await user.click(await screen.findByTestId('start-yes'));
    await currentQuestionId();
    act(() => {
      window.history.pushState({ idx: 5 }, '', '/q/10');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('redirects /contact to /email (answers kept) when the email is not in memory', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await walkQuestions(user);
    act(() => {
      window.history.pushState({ idx: 9 }, '', '/contact');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByTestId('email-submit');
    expect(window.location.pathname).toBe('/email');
  });

  it('guardRedirect: contact with complete answers but no valid email goes to the email route', () => {
    const answers: AnswerMap = {};
    let id: QuestionId | typeof EMAIL_STEP = QUESTIONS[0]!.id;
    for (let i = 0; i < 40 && id !== EMAIL_STEP; i++) {
      const q: (typeof QUESTIONS)[number] = QUESTIONS.find((x) => x.id === id)!;
      const value = q.id === 'receiving_ben' ? 'none' : q.id === 'page_sm72h5' ? 'gt_20_hours' : q.options[0]!.value;
      const next = resolveNext(q.id, value, answers);
      answers[q.id] = value;
      id = next;
    }
    expect(id).toBe(EMAIL_STEP);
    const base = { startAnswer: 'yes', answers, email: '' } as unknown as AppState;
    expect(guardRedirect({ kind: 'contact' }, base)).toBe(pathForTarget(EMAIL_STEP));
    expect(pathForTarget(EMAIL_STEP)).toBe('/email');
    expect(guardRedirect({ kind: 'contact' }, { ...base, email: 'not-an-email' })).toBe('/email');
    expect(guardRedirect({ kind: 'contact' }, { ...base, email: 'ada@example.com' })).toBeNull();
    // incomplete answers or no start answer still go to the start
    expect(guardRedirect({ kind: 'contact' }, { ...base, answers: {} })).toBe('/');
    expect(guardRedirect({ kind: 'contact' }, { ...base, startAnswer: null })).toBe('/');
  });
});

describe('navigation', () => {
  it('Back control and browser history return to earlier screens with the answer kept', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await user.click(await screen.findByTestId('start-yes'));
    await pick(user, 'none');
    expect(await currentQuestionId()).toBe('page_sm72h5');
    await user.click(screen.getByTestId('back'));
    await waitFor(() => expect(window.location.pathname).toBe('/q/1'));
    expect(await currentQuestionId()).toBe('receiving_ben');
    expect(screen.getByTestId('option-none')).toHaveAttribute('aria-pressed', 'true');

    act(() => window.history.forward());
    await waitFor(() => expect(window.location.pathname).toBe('/q/2'));
  });

  it('changing an earlier answer drops answers that are no longer on the path', async () => {
    installApi();
    const user = setup('/');
    renderApp();
    await user.click(await screen.findByTestId('start-yes'));
    await pick(user, 'none');
    await pick(user, 'not_working');
    expect(await currentQuestionId()).toBe('lastworked');
    await user.click(screen.getByTestId('back'));
    await waitFor(() => expect(window.location.pathname).toBe('/q/2'));
    await pick(user, 'gt_20_hours');
    expect(await currentQuestionId()).toBe('fiveyearwork');
  });

  it('auto-advances 260 ms after selection and shows the selected state first', async () => {
    installApi();
    setup('/');
    uiConfig.autoAdvanceMs = 260;
    vi.useFakeTimers();
    renderApp();
    fireEvent.click(screen.getByTestId('start-yes'));
    expect(window.location.pathname).toBe('/q/1');
    fireEvent.click(screen.getByTestId('option-none'));
    expect(screen.getByTestId('option-none')).toHaveAttribute('aria-pressed', 'true');
    act(() => {
      vi.advanceTimersByTime(259);
    });
    expect(window.location.pathname).toBe('/q/1');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(window.location.pathname).toBe('/q/2');
  });

  it('survives a reload mid-funnel via sessionStorage', async () => {
    installApi();
    const user = setup('/');
    const first = renderApp();
    await user.click(await screen.findByTestId('start-yes'));
    await pick(user, 'none');
    first.unmount();
    const { reloadStoreForTests } = await import('../lib/store');
    reloadStoreForTests();
    renderApp();
    expect(await currentQuestionId()).toBe('page_sm72h5');
  });
});

describe('attribution and variants', () => {
  it('captures parameters, strips the query string, derives fbc, sends them with the lead', async () => {
    const api = installApi();
    const user = setup('/?utm_source=facebook&utm_campaign=c1&fbclid=abc123&p=12&f=65&phone=5550100199&rep=Bob&amount=9&timer=1');
    renderApp();
    expect(window.location.search).toBe('');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(findHeadlineVariant('12')!.headline);
    expect(screen.getByText(findHeadlineVariant('12')!.optinQuestion)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Bob');

    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    await screen.findByTestId('result');

    const body = api.leads()[0]!.body as {
      variant: string;
      start: { age_threshold: number };
      attribution: Record<string, string | null>;
    };
    expect(body.variant).toBe('p12');
    expect(body.start.age_threshold).toBe(50);
    expect(body.attribution.utm_source).toBe('facebook');
    expect(body.attribution.utm_campaign).toBe('c1');
    expect(body.attribution.fbclid).toBe('abc123');
    expect(body.attribution.fbc).toMatch(/^fb\.1\.\d+\.abc123$/);
    expect(body.attribution.landing_url).toBe(`${window.location.origin}/`);
    expect(JSON.stringify(body)).not.toContain('5550100199');
    expect(JSON.stringify(body)).not.toContain('Bob');
  });

  it('?f overrides the age in the start question when there is no headline variant', async () => {
    installApi();
    setup('/?f=62');
    renderApp();
    expect(screen.getByText(startQuestionText(62))).toBeInTheDocument();
  });

  it('ignores an unknown variant id', async () => {
    installApi();
    setup('/?p=999');
    renderApp();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(START_SCREEN.defaultHeadline);
  });
});

describe('third parties and Meta', () => {
  it('makes no request to any other origin and loads no script when Meta is disabled', async () => {
    const api = installApi();
    const user = setup('/?utm_source=x');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    await screen.findByTestId('result');
    flushEvents();
    expect(api.calls.length).toBeGreaterThan(3);
    for (const c of api.calls) {
      expect(new URL(c.url, window.location.href).origin).toBe(window.location.origin);
    }
    expect(document.querySelectorAll('script[src]')).toHaveLength(0);
    expect((window as unknown as { fbq?: unknown }).fbq).toBeUndefined();
  });

  it('with Meta enabled: autoConfig off, init without user data, PageView once, Lead once with the response event id', async () => {
    const api = installApi();
    api.config = { meta: { enabled: true, pixel_id: '1234567890' } };
    api.leadReplies = [() => json(200, { ok: true, result: 'accepted', event_id: 'lead-from-server', request_id: 'r' })];
    const user = setup('/');
    renderApp();
    await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    await screen.findByTestId('result');
    await waitFor(() => {
      const fbq = (window as unknown as { fbq?: { queue: unknown[] } }).fbq;
      expect(fbq?.queue.length).toBe(4);
    });
    const fbq = (window as unknown as { fbq: { queue: ArrayLike<unknown>[] } }).fbq;
    const calls = fbq.queue.map((a) => Array.from(a));
    expect(calls).toEqual([
      ['set', 'autoConfig', false, '1234567890'],
      ['init', '1234567890'],
      ['track', 'PageView'],
      ['track', 'Lead', {}, { eventID: 'lead-from-server' }],
    ]);
    expect(document.querySelectorAll('script[src^="https://connect.facebook.net/"]')).toHaveLength(1);
  });

  it('rejects a malformed pixel id', async () => {
    const api = installApi();
    api.config = { meta: { enabled: true, pixel_id: '1");alert(1);("' } };
    setup('/');
    renderApp();
    await waitFor(() => expect(api.calls.some((c) => c.url === '/api/config')).toBe(true));
    await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelectorAll('script[src]')).toHaveLength(0);
  });
});

describe('first-party events', () => {
  it('sends schema-valid batches without any answer value', async () => {
    const api = installApi();
    const user = setup('/');
    renderApp();
    const answers = await reachContact(user);
    await fillContact(user);
    await user.click(screen.getByTestId('contact-submit'));
    await screen.findByTestId('result');
    flushEvents();

    const batches = api.events().map((c) => c.body);
    expect(batches.length).toBeGreaterThan(0);
    const names = new Set<string>();
    for (const b of batches) {
      const r = funnelEventsBatchSchema.safeParse(b);
      expect(r.success).toBe(true);
      if (r.success) r.data.events.forEach((e) => names.add(e.name));
    }
    for (const n of ['funnel_view', 'step_view', 'step_complete', 'email_view', 'contact_view', 'submit_attempt', 'submit_success', 'result_view']) {
      expect(names.has(n)).toBe(true);
    }
    const raw = JSON.stringify(batches);
    for (const v of Object.values(answers)) {
      if (v === 'yes' || v === 'no') continue;
      expect(raw).not.toContain(`"${v}"`);
    }
    expect(raw).not.toMatch(/example\.com|555/);
    for (const c of api.events()) expect(c.method).toBe('POST');
  });
});

describe('legal pages', () => {
  it('serves privacy and terms as draft placeholders without changing the title', async () => {
    installApi();
    setup('/privacy');
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByRole('note').textContent).toBe('DRAFT - not legal advice');
    expect(document.title).toBe('Get Started');
  });
});
