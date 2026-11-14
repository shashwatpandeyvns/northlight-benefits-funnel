import { useEffect, useRef } from 'react';
import type { InputHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { BENEFIT_CLAIM, BRAND_NAME, DISCLAIMER_TEXT, IMPORTANT_NOTICE_TEXT } from '@funnel/shared';
import { navigate } from '../lib/router';
import { useOnline } from '../lib/online';
import { Wordmark } from './brand';
import { Icon } from './icons';
import type { IconName } from './icons';

export function AppLink({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={onClick} className={className ?? 'font-medium text-brand underline decoration-brand/40 underline-offset-[3px] hover:decoration-brand'}>
      {children}
    </a>
  );
}

/** Step meter content shown under the header on funnel steps. */
export interface StepInfo {
  readonly label: string;
  readonly hint: string;
}

const WIDTH = {
  step: 'max-w-[40rem]',
  wide: 'max-w-[70rem]',
  prose: 'max-w-[44rem]',
} as const;

export function Shell({
  children,
  progress,
  step,
  width = 'step',
}: {
  children: ReactNode;
  progress?: number;
  step?: StepInfo;
  width?: keyof typeof WIDTH;
}) {
  const online = useOnline();
  const container = `mx-auto w-full ${WIDTH[width]} px-4 sm:px-6`;
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-field focus:bg-card focus:px-4 focus:py-3 focus:font-semibold focus:text-brand focus:shadow-e2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur-md supports-[backdrop-filter]:bg-paper/80">
        <div className={`${container} flex h-16 items-center justify-between gap-3`}>
          <Wordmark />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-sm font-medium text-ink-2 shadow-e1 ring-1 ring-line">
            <Icon name="lock" className="size-4 text-brand" />
            <span className="max-[379px]:sr-only">Secure form</span>
          </span>
        </div>
        {progress !== undefined && <StepMeter value={progress} step={step} className={container} />}
      </header>
      {!online && (
        <div role="status" className="border-b border-dawn/60 bg-dawn-soft">
          <p className={`${container} flex items-start gap-2.5 py-3 text-[0.9375rem] text-ink`}>
            <Icon name="wifiOff" className="mt-0.5 size-5 shrink-0 text-ink-2" />
            <span>
              <strong className="font-semibold">You&rsquo;re offline.</strong> Your answers are kept in this tab. Reconnect to continue.
            </span>
          </p>
        </div>
      )}
      <main id="main" className={`${container} flex-1 pb-14 pt-6 sm:pt-10`}>
        {children}
      </main>
      <Footer />
    </div>
  );
}

function Footer() {
  return (
    <footer className="border-t border-line bg-card">
      <div className="mx-auto w-full max-w-[70rem] px-4 py-10 sm:px-6">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <Wordmark compact />
          <nav aria-label="Legal" className="flex flex-wrap gap-x-6 gap-y-1 text-[0.9375rem]">
            <AppLink to="/terms" className="inline-flex min-h-12 items-center text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-brand">
              Terms of Use
            </AppLink>
            <AppLink to="/privacy" className="inline-flex min-h-12 items-center text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-brand">
              Privacy Policy
            </AppLink>
          </nav>
        </div>
        <div className="mt-6 grid gap-4 border-t border-line pt-6 text-sm leading-relaxed text-subtle lg:grid-cols-2 lg:gap-10">
          <p>
            <strong className="font-semibold text-ink-2">Not a government website.</strong> {DISCLAIMER_TEXT}
          </p>
          <div className="space-y-4">
            <p>{IMPORTANT_NOTICE_TEXT}</p>
            <p id="benefit-footnote">
              {BENEFIT_CLAIM.footnote}{' '}
              <a
                href={BENEFIT_CLAIM.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-ink-2 underline underline-offset-2 hover:text-brand"
              >
                SSA source (opens in a new tab)
              </a>
            </p>
          </div>
        </div>
        <p className="mt-6 text-sm text-subtle">
          &copy; {new Date().getFullYear()} {BRAND_NAME}
        </p>
      </div>
    </footer>
  );
}

function StepMeter({ value, step, className }: { value: number; step?: StepInfo; className: string }) {
  return (
    <div className={`${className} pb-3`}>
      {step && (
        <div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
          <span className="font-semibold text-ink">{step.label}</span>
          <span className="truncate text-ink-2">{step.hint}</span>
        </div>
      )}
      <div
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={step ? `${step.label}, ${value}% complete` : `${value}% complete`}
        data-testid="progress"
        className="h-2 w-full overflow-hidden rounded-full bg-brand-soft"
      >
        <div className="progress-fill h-full rounded-full" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

/** Microcopy by progress band. Honest: it describes where the bar is, not how many questions remain. */
export function motivation(percent: number): string {
  if (percent < 35) return 'Just a few quick questions';
  if (percent < 60) return 'Nice, you’re making progress';
  if (percent < 85) return 'More than halfway there';
  return 'Almost done';
}

export function BackButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      data-testid="back"
      onClick={onClick}
      disabled={disabled}
      className="-ml-3 mb-3 inline-flex min-h-12 items-center gap-1.5 rounded-full px-3 text-base font-medium text-ink-2 transition-colors hover:bg-brand-tint hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Icon name="chevronLeft" className="size-5" strokeWidth={2.4} />
      Back
    </button>
  );
}

/** Focuses the screen heading when a screen mounts, so keyboard and screen-reader users land on it. */
export function useHeadingFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

export const primaryButton =
  'group inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-control bg-brand px-6 py-3 text-lg font-semibold text-white shadow-e3 transition-[background-color,box-shadow,transform] duration-150 hover:bg-brand-strong active:translate-y-px disabled:cursor-not-allowed disabled:bg-brand/80 disabled:shadow-none';

export const inputClass =
  'block h-14 w-full rounded-field border-2 border-field bg-card text-lg text-ink shadow-e1 transition-[border-color,box-shadow] duration-150 placeholder:text-subtle hover:border-ink-2 focus:border-brand focus:shadow-none focus:outline-none focus:ring-4 focus:ring-brand/20 aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/15';

export const headingClass = 'font-display text-title font-semibold text-ink outline-none';

export function FieldError({ id, testId, message }: { id: string; testId: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} data-testid={testId} role="alert" className="mt-2 flex items-start gap-1.5 text-base font-medium text-danger">
      <Icon name="alert" className="mt-0.5 size-[1.125rem] shrink-0" />
      {message}
    </p>
  );
}

type NativeInput = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className' | 'value' | 'onChange' | 'prefix'>;

/** Labelled input with a leading icon, optional fixed prefix, valid tick, error and help text. */
export function TextField({
  id,
  testId,
  label,
  icon,
  prefix,
  value,
  onValue,
  error,
  errorId,
  errorTestId,
  help,
  helpId,
  valid = false,
  inputRef,
  ...native
}: {
  id: string;
  testId: string;
  label: ReactNode;
  icon: IconName;
  prefix?: string;
  value: string;
  onValue: (v: string) => void;
  error: string | null;
  errorId: string;
  errorTestId: string;
  help?: ReactNode;
  helpId?: string;
  valid?: boolean;
  inputRef?: Ref<HTMLInputElement>;
} & NativeInput) {
  const describedBy = [error ? errorId : null, help ? helpId : null].filter(Boolean).join(' ') || undefined;
  // With a fixed prefix (+1) the prefix itself is the visual cue; skipping the icon keeps room for the value at 320 px.
  const pad = prefix ? 'pl-[3.75rem]' : 'pl-12';
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-base font-semibold text-ink">
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-ink-2">
          {!prefix && <Icon name={icon} className="size-5" />}
          {prefix && (
            <span className="border-r border-line-strong pr-2.5 text-lg font-medium text-ink" aria-hidden="true">
              {prefix}
            </span>
          )}
        </span>
        <input
          ref={inputRef}
          id={id}
          data-testid={testId}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onValue(e.target.value)}
          className={`${inputClass} ${pad} pr-11`}
          {...native}
        />
        {valid && !error && (
          <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-4 text-success">
            <span className="flex size-6 animate-pop items-center justify-center rounded-full bg-success-soft">
              <Icon name="check" className="size-4" strokeWidth={3} />
            </span>
          </span>
        )}
      </div>
      <FieldError id={errorId} testId={errorTestId} message={error} />
      {help && (
        <p id={helpId} className="mt-2 text-[0.9375rem] text-ink-2">
          {help}
        </p>
      )}
    </div>
  );
}

export function TrustLine({ icon = 'lock', children }: { icon?: IconName; children: ReactNode }) {
  return (
    <p className="flex items-center justify-center gap-2 text-[0.9375rem] text-ink-2">
      <Icon name={icon} className="size-4 shrink-0 text-brand" />
      <span>{children}</span>
    </p>
  );
}

export function Callout({ icon = 'info', tone = 'brand', children }: { icon?: IconName; tone?: 'brand' | 'dawn'; children: ReactNode }) {
  const tones = { brand: 'bg-brand-tint ring-brand/15', dawn: 'bg-dawn-soft ring-dawn/40' } as const;
  return (
    <div className={`flex gap-3 rounded-control p-4 text-[0.9375rem] leading-relaxed text-ink ring-1 ${tones[tone]}`}>
      <Icon name={icon} className="mt-0.5 size-5 shrink-0 text-brand" />
      <div>{children}</div>
    </div>
  );
}
