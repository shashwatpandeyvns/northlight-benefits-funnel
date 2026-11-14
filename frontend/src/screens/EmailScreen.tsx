import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { EMAIL_STEP_COPY, normalizeEmail } from '@funnel/shared';
import { suggestEmail } from '../lib/emailSuggest';
import { track } from '../lib/events';
import { pathForTarget, walkAnswers } from '../lib/flow';
import { goBack, navigate } from '../lib/router';
import { patch, useAppState } from '../lib/store';
import { Icon } from '../components/icons';
import { BackButton, Shell, TextField, TrustLine, headingClass, primaryButton, useHeadingFocus } from '../components/ui';

export function EmailScreen() {
  const s = useAppState();
  const [value, setValue] = useState(s.email);
  const [error, setError] = useState<string | null>(s.emailServerError);
  const headingRef = useHeadingFocus<HTMLHeadingElement>();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    track('email_view', 'email');
  }, []);

  const last = walkAnswers(s.answers).path.at(-1);
  const suggestion = suggestEmail(value);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const r = normalizeEmail(value);
    if (!r.ok) {
      setError(r.message);
      inputRef.current?.focus();
      return;
    }
    patch({ email: value.trim(), emailServerError: null });
    track('step_complete', 'email');
    navigate('/contact');
  };

  return (
    <Shell progress={100} step={{ label: 'Your results', hint: '2 short steps left' }}>
      <div className="animate-step-in">
        <BackButton onClick={() => goBack(last ? pathForTarget(last) : '/')} />
        <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-success-soft px-3.5 py-1.5 text-sm font-semibold text-success">
          <Icon name="check" className="size-4" strokeWidth={3} />
          Answers complete
        </p>
        <h1 ref={headingRef} tabIndex={-1} className={headingClass}>
          {EMAIL_STEP_COPY.heading}
        </h1>
        <p className="mt-3 text-lg text-ink-2">{EMAIL_STEP_COPY.subheading}</p>

        <form onSubmit={onSubmit} noValidate className="mt-7 rounded-card bg-card p-5 shadow-e2 ring-1 ring-line sm:p-7">
          <TextField
            id="email"
            testId="email-input"
            errorId="email-error"
            errorTestId="email-error"
            label={EMAIL_STEP_COPY.prompt}
            icon="mail"
            inputRef={inputRef}
            type="text"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="send"
            placeholder={EMAIL_STEP_COPY.placeholder}
            value={value}
            valid={!suggestion && normalizeEmail(value).ok}
            error={error}
            onValue={(v) => {
              setValue(v);
              if (error) setError(null);
            }}
          />
          {suggestion && !error && (
            <p className="mt-2 text-[0.9375rem] text-ink-2" aria-live="polite">
              Did you mean{' '}
              <button
                type="button"
                onClick={() => {
                  setValue(suggestion);
                  inputRef.current?.focus();
                }}
                className="inline-flex min-h-8 items-center rounded font-semibold text-brand underline underline-offset-2 hover:text-brand-strong"
              >
                {suggestion}
              </button>
              ?
            </p>
          )}
          <button type="submit" data-testid="email-submit" className={`${primaryButton} mt-5`}>
            {EMAIL_STEP_COPY.submitLabel}
            <Icon name="arrowRight" className="size-5 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={2.4} />
          </button>
          <p className="mt-4 text-center text-[0.9375rem] font-medium text-ink-2">{EMAIL_STEP_COPY.notice}</p>
        </form>

        <div className="mt-6">
          <TrustLine>Sent over an encrypted connection.</TrustLine>
        </div>
      </div>
    </Shell>
  );
}
