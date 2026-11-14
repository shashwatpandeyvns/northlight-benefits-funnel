import { useEffect, useId, useRef, useState } from 'react';
import { track } from '../lib/events';
import { uiConfig } from '../lib/config';
import { useAppState } from '../lib/store';
import { DoneArt } from '../components/brand';
import { Icon } from '../components/icons';
import type { IconName } from '../components/icons';
import { Callout, Shell, headingClass, useHeadingFocus } from '../components/ui';

/** Step 1 is literally true (the server answered 200); the other two describe the short pause before the summary. */
const CHECKS = ['Answers received', 'Checking your responses', 'Preparing your next steps'] as const;

const NEXT: readonly { icon: IconName; title: string; body: string }[] = [
  { icon: 'phone', title: 'Keep your phone nearby', body: 'So you don’t miss a call or text about next steps.' },
  { icon: 'doc', title: 'Have your details handy', body: 'Your work history, doctor names and dates, and any letters from Social Security can help the conversation.' },
  { icon: 'chat', title: 'Ask questions first', body: 'You can ask how they work and what it costs before you agree to anything.' },
];

function Ring({ fraction }: { fraction: number }) {
  const id = useId();
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative mx-auto size-36">
      <svg viewBox="0 0 120 120" className="size-36 -rotate-90" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0d5c63" />
            <stop offset="1" stopColor="#2a9d8f" />
          </linearGradient>
        </defs>
        <circle cx="60" cy="60" r={r} fill="none" strokeWidth="9" className="ring-track" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={c}
          className="ring-fill"
          style={{ strokeDashoffset: c * (1 - fraction) }}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[1.875rem] font-bold tracking-tight tabular-nums text-ink" aria-hidden="true">
        {Math.round(fraction * 100)}%
      </span>
    </div>
  );
}

/** Local-state confirmation only: no rep persona, no privacy claims, no phone link (ASSUMPTIONS A-27). */
export function ResultScreen() {
  const { submitted } = useAppState();
  const total = uiConfig.resultDelayMs;
  const [elapsed, setElapsed] = useState(total <= 0 ? total : 0);
  const done = elapsed >= total;
  const headingRef = useHeadingFocus<HTMLHeadingElement>();
  const doneHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (submitted) track('result_view', 'result', { sessionId: submitted.sessionId, variant: submitted.variant });
  }, [submitted]);

  useEffect(() => {
    if (done) return;
    const started = Date.now();
    const t = setInterval(() => setElapsed(Math.min(total, Date.now() - started)), 60);
    return () => clearInterval(t);
  }, [done, total]);

  useEffect(() => {
    if (done) doneHeadingRef.current?.focus({ preventScroll: true });
  }, [done]);

  const fraction = total <= 0 ? 1 : elapsed / total;
  // The first check is already true when this screen appears; the timer walks through the other two.
  const active = Math.min(CHECKS.length - 1, 1 + Math.floor(fraction * (CHECKS.length - 1)));

  return (
    <Shell>
      <section data-testid="result" data-state={done ? 'done' : 'working'}>
        {done ? (
          <div className="animate-step-in">
            <DoneArt className="size-24" />
            <h1 ref={doneHeadingRef} tabIndex={-1} className={`${headingClass} mt-6`}>
              {submitted?.firstName ? `Thank you, ${submitted.firstName}. We got your information.` : 'Thank you. We got your information.'}
            </h1>
            <p className="mt-4 text-lg leading-relaxed text-ink-2">
              Your answers and contact details were received. A disability firm or partner may call or text you
              {submitted?.phoneDisplay ? ` at ${submitted.phoneDisplay}` : ''} about next steps.
            </p>

            <div className="mt-8 rounded-card bg-card p-5 shadow-e2 ring-1 ring-line sm:p-7">
              <h2 className="font-display text-[1.5rem] font-semibold text-ink">What happens next</h2>
              <ol className="mt-5 space-y-5">
                {NEXT.map((n, i) => (
                  <li key={n.title} className="flex gap-4">
                    <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                      <Icon name={n.icon} className="size-5" />
                      <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-brand text-[0.6875rem] font-bold text-white">
                        {i + 1}
                      </span>
                    </span>
                    <div>
                      <h3 className="font-semibold text-ink">{n.title}</h3>
                      <p className="mt-0.5 text-ink-2">{n.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="mt-6">
              <Callout>
                This is not a decision on any benefit. Eligibility is decided by the Social Security Administration.
              </Callout>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-md animate-step-in rounded-hero bg-card px-6 py-9 text-center shadow-e3 ring-1 ring-line sm:px-10">
            <Ring fraction={fraction} />
            <h1 ref={headingRef} tabIndex={-1} className="mt-6 font-display text-[1.625rem] font-semibold text-ink outline-none">
              Reviewing your answers...
            </h1>
            <ul className="mx-auto mt-6 max-w-xs space-y-3 text-left">
              {CHECKS.map((label, i) => {
                const state = i < active ? 'done' : i === active ? 'active' : 'todo';
                return (
                  <li key={label} className={`flex items-center gap-3 text-base ${state === 'todo' ? 'text-subtle' : 'text-ink'}`}>
                    <span className="flex size-6 shrink-0 items-center justify-center">
                      {state === 'done' && (
                        <span className="flex size-6 animate-pop items-center justify-center rounded-full bg-success text-white">
                          <Icon name="check" className="size-3.5" strokeWidth={3.4} />
                        </span>
                      )}
                      {state === 'active' && <span className="spinner spinner-brand" aria-hidden="true" />}
                      {state === 'todo' && <span className="size-5 rounded-full border-2 border-line-strong" />}
                    </span>
                    <span className={state === 'active' ? 'font-semibold' : ''}>{label}</span>
                  </li>
                );
              })}
            </ul>
            <p className="sr-only" aria-live="polite">
              {CHECKS[active]}
            </p>
          </div>
        )}
      </section>
    </Shell>
  );
}
