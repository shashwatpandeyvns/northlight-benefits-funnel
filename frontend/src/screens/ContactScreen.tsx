import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  CONTACT_STEP_COPY,
  currentConsent,
  formatPhoneAsYouType,
  normalizeName,
  normalizeUsPhone,
} from '@funnel/shared';
import { track } from '../lib/events';
import { trackLead } from '../lib/meta';
import { goBack, navigate } from '../lib/router';
import { buildLeadBody, submitFailureMessage, submitLead } from '../lib/submit';
import type { SubmitFailureMessage, SubmitResult } from '../lib/submit';
import { completeSubmission, getState, patch, rotateIdempotencyKey, useAppState } from '../lib/store';
import { Icon } from '../components/icons';
import { AppLink, BackButton, Shell, TextField, TrustLine, headingClass, primaryButton, useHeadingFocus } from '../components/ui';

type Field = 'first' | 'last' | 'phone';
type Errors = Record<Field, string | null>;
const NO_ERRORS: Errors = { first: null, last: null, phone: null };
const ORDER: readonly Field[] = ['first', 'last', 'phone'];

const SERVER_FIELD: Record<string, Field> = {
  'contact.first_name': 'first',
  'contact.last_name': 'last',
  'contact.phone': 'phone',
};

function check(field: Field, value: string): string | null {
  if (field === 'phone') {
    const r = normalizeUsPhone(value);
    return r.ok ? null : r.message;
  }
  const r = normalizeName(value);
  return r.ok ? null : r.message;
}

export function ContactScreen() {
  const s = useAppState();
  const consent = currentConsent('contact_tcpa');
  const [first, setFirst] = useState(s.firstName);
  const [last, setLast] = useState(s.lastName);
  const [phone, setPhone] = useState(s.phone);
  const [hp, setHp] = useState('');
  const [errors, setErrors] = useState<Errors>(NO_ERRORS);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<SubmitFailureMessage | null>(null);
  const failed = failure !== null;
  const inflight = useRef(false);
  const headingRef = useHeadingFocus<HTMLHeadingElement>();
  const refs = {
    first: useRef<HTMLInputElement>(null),
    last: useRef<HTMLInputElement>(null),
    phone: useRef<HTMLInputElement>(null),
  };

  const errorPanel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    track('contact_view', 'contact');
  }, []);

  // Bring the failure panel (and its Try again button) into view; role=alert announces it.
  useEffect(() => {
    if (failed) errorPanel.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [failed]);

  const setError = (f: Field, message: string | null) => setErrors((e) => ({ ...e, [f]: message }));
  const values: Record<Field, string> = { first, last, phone };
  const focusFirstInvalid = (e: Errors) => {
    const f = ORDER.find((k) => e[k]);
    if (f) refs[f].current?.focus();
  };

  const onBlur = (f: Field) => {
    // Blur only reports empty fields; format problems wait for submit.
    if (values[f].trim() === '' || (f === 'phone' && values.phone.replace(/\D/g, '') === '')) {
      setError(f, check(f, values[f]));
    }
  };

  const send = async () => {
    const snapshot = getState();
    const sessionAtSend = { sessionId: snapshot.sessionId, variant: snapshot.variant };
    track('submit_attempt', 'contact');
    let result: SubmitResult = await submitLead(buildLeadBody(snapshot), snapshot.idempotencyKey, hp);
    if (result.kind === 'conflict') {
      // Same key, different body: the visitor edited data after an earlier attempt. Use a new key once.
      const key = rotateIdempotencyKey();
      result = await submitLead(buildLeadBody(getState()), key, hp);
    }

    if (result.kind === 'ok') {
      track('submit_success', 'contact', sessionAtSend);
      const p = normalizeUsPhone(snapshot.phone);
      completeSubmission({
        firstName: snapshot.firstName,
        phoneDisplay: p.ok ? p.display : '',
        sessionId: sessionAtSend.sessionId,
        variant: sessionAtSend.variant,
        eventId: result.eventId,
      });
      void trackLead(result.eventId);
      navigate('/result', { replace: true });
      return;
    }

    track('submit_error', 'contact', sessionAtSend);
    if (result.kind === 'invalid') {
      const next: Errors = { ...NO_ERRORS };
      let matched = false;
      for (const [path, message] of Object.entries(result.fields)) {
        const f = SERVER_FIELD[path];
        if (f) {
          next[f] = message;
          matched = true;
        } else if (path === 'contact.email') {
          patch({ emailServerError: message });
          inflight.current = false;
          navigate('/email', { replace: true });
          return;
        }
      }
      setErrors(next);
      if (matched) {
        setPending(false);
        inflight.current = false;
        focusFirstInvalid(next);
        return;
      }
    }
    setPending(false);
    setFailure(submitFailureMessage(result));
    inflight.current = false;
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (inflight.current) return;
    const next: Errors = {
      first: check('first', first),
      last: check('last', last),
      phone: check('phone', phone),
    };
    setErrors(next);
    setFailure(null);
    if (next.first || next.last || next.phone) {
      focusFirstInvalid(next);
      return;
    }
    patch({ firstName: first, lastName: last, phone });
    inflight.current = true;
    setPending(true);
    void send();
  };

  return (
    <Shell progress={100} step={{ label: 'Final step', hint: 'Almost done' }}>
      <div className="animate-step-in">
        <BackButton onClick={() => goBack('/email')} disabled={pending} />
        <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
          {CONTACT_STEP_COPY.heading}
        </h1>
        <form
          onSubmit={onSubmit}
          noValidate
          aria-busy={pending}
          className="mt-7 space-y-5 rounded-card bg-card p-5 shadow-e2 ring-1 ring-line sm:p-7"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              id="first-name"
              testId="first-name-input"
              errorId="first-name-error"
              errorTestId="first-name-error"
              label={CONTACT_STEP_COPY.firstNamePlaceholder}
              icon="user"
              inputRef={refs.first}
              type="text"
              autoComplete="given-name"
              autoCapitalize="words"
              enterKeyHint="next"
              value={first}
              valid={first.trim() !== '' && check('first', first) === null}
              error={errors.first}
              onValue={(v) => {
                setFirst(v);
                if (errors.first) setError('first', null);
              }}
              onBlur={() => onBlur('first')}
            />
            <TextField
              id="last-name"
              testId="last-name-input"
              errorId="last-name-error"
              errorTestId="last-name-error"
              label={CONTACT_STEP_COPY.lastNamePlaceholder}
              icon="user"
              inputRef={refs.last}
              type="text"
              autoComplete="family-name"
              autoCapitalize="words"
              enterKeyHint="next"
              value={last}
              valid={last.trim() !== '' && check('last', last) === null}
              error={errors.last}
              onValue={(v) => {
                setLast(v);
                if (errors.last) setError('last', null);
              }}
              onBlur={() => onBlur('last')}
            />
          </div>
          <TextField
            id="phone"
            testId="phone-input"
            errorId="phone-error"
            errorTestId="phone-error"
            label={CONTACT_STEP_COPY.phonePlaceholder}
            icon="phone"
            prefix="+1"
            inputRef={refs.phone}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            enterKeyHint="done"
            placeholder="(555) 555-0100"
            value={phone}
            valid={normalizeUsPhone(phone).ok}
            error={errors.phone}
            help={CONTACT_STEP_COPY.phoneHelp}
            helpId="phone-help"
            onValue={(v) => {
              setPhone(formatPhoneAsYouType(v));
              if (errors.phone) setError('phone', null);
            }}
            onBlur={() => onBlur('phone')}
          />

          {/* Honeypot: invisible to people, tempting to bots. */}
          <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
            <label>
              Leave this field empty
              <input type="text" name="website" tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} />
            </label>
          </div>

          {failure && (
            <div
              ref={errorPanel}
              role="alert"
              data-testid="submit-error"
              data-kind={failure.kind}
              className="flex gap-3 rounded-control bg-danger-soft p-4 ring-1 ring-danger/30"
            >
              <Icon name={failure.kind === 'rate_limited' ? 'clock' : 'wifiOff'} className="mt-0.5 size-5 shrink-0 text-danger" />
              <div className="text-base text-ink">
                <p className="font-semibold text-danger">{failure.title}</p>
                <p className="mt-1">{failure.detail}</p>
                <button
                  type="button"
                  data-testid="submit-retry"
                  onClick={() => onSubmit({ preventDefault() {} } as FormEvent)}
                  className="mt-3 inline-flex min-h-12 items-center gap-2 rounded-control border-2 border-danger bg-card px-4 font-semibold text-danger transition-colors hover:bg-danger hover:text-white"
                >
                  <Icon name="refresh" className="size-5" />
                  Try again
                </button>
              </div>
            </div>
          )}

          <div className="rounded-control bg-paper/70 p-4 ring-1 ring-line">
            <p data-testid="consent-text" className="text-sm leading-relaxed text-ink-2">
              {consent.text}
            </p>
            <p className="mt-2 text-sm text-ink-2">
              Read the <AppLink to="/privacy">Privacy Policy</AppLink> and <AppLink to="/terms">Terms of Use</AppLink>.
            </p>
          </div>

          <button type="submit" data-testid="contact-submit" disabled={pending} className={primaryButton}>
            {pending && <span className="spinner" aria-hidden="true" />}
            <span>{pending ? 'Sending...' : CONTACT_STEP_COPY.submitLabel}</span>
            {!pending && <Icon name="arrowRight" className="size-5 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={2.4} />}
          </button>
        </form>

        <div className="mt-6">
          <TrustLine>Sent over an encrypted connection.</TrustLine>
        </div>
      </div>
    </Shell>
  );
}
