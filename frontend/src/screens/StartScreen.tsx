import { BENEFIT_CLAIM, START_SCREEN, startQuestionText } from '@funnel/shared';
import { variantFor } from '../lib/attribution';
import { track } from '../lib/events';
import { navigate } from '../lib/router';
import { setStart, useAppState } from '../lib/store';
import { HeroArt } from '../components/brand';
import { Icon } from '../components/icons';
import type { IconName } from '../components/icons';
import { Shell, useHeadingFocus } from '../components/ui';

/** Renders shared copy verbatim, only wrapping the benefit amount for emphasis and tying it to the footnote. */
function WithAmount({ text }: { text: string }) {
  const parts = text.split(BENEFIT_CLAIM.amount);
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              <span className="amount-mark">{BENEFIT_CLAIM.amount}</span>
              <sup aria-hidden="true" className="ml-px text-[0.7em] font-semibold text-ink-2">
                *
              </sup>
            </>
          )}
        </span>
      ))}
    </>
  );
}

const TRUST: readonly { icon: IconName; title: string; body: string }[] = [
  { icon: 'clock', title: 'Takes about 2 minutes', body: 'Tap your answers. No account, no paperwork.' },
  { icon: 'lock', title: 'Private and secure', body: 'Encrypted connection. Your answers are never shared with advertisers.' },
  { icon: 'shield', title: 'Independent service', body: 'We are not the Social Security Administration.' },
];

const STEPS: readonly { icon: IconName; title: string; body: string }[] = [
  { icon: 'list', title: 'Answer a few questions', body: 'Simple multiple-choice questions about your work, health and any application.' },
  { icon: 'mail', title: 'Tell us how to reach you', body: 'Share your email and phone number on the last step.' },
  { icon: 'chat', title: 'Hear about next steps', body: 'A disability firm or partner may contact you about your options.' },
];

function ChoiceTile({ value, label, onChoose }: { value: 'yes' | 'no'; label: string; onChoose: () => void }) {
  const yes = value === 'yes';
  return (
    <button
      type="button"
      data-testid={`start-${value}`}
      onClick={onChoose}
      className="group flex min-h-32 flex-col items-center justify-center gap-3 rounded-card border-2 border-line-strong/70 bg-card px-4 py-5 shadow-e1 transition-[border-color,box-shadow,background-color] duration-150 hover:border-brand hover:shadow-e2 active:bg-brand-tint"
    >
      <span
        className={
          'flex size-12 items-center justify-center rounded-full transition-colors ' +
          (yes ? 'bg-success-soft text-success group-hover:bg-success group-hover:text-white' : 'bg-danger-soft text-danger group-hover:bg-danger group-hover:text-white')
        }
      >
        <Icon name={yes ? 'check' : 'x'} className="size-6" strokeWidth={3} />
      </span>
      <span className="text-xl font-bold tracking-wide text-ink">{label}</span>
    </button>
  );
}

export function StartScreen() {
  const s = useAppState();
  const variant = variantFor(s.variant);
  const headingRef = useHeadingFocus<HTMLHeadingElement>();

  const headline = variant ? variant.headline : START_SCREEN.defaultHeadline;
  const description = variant ? variant.description : START_SCREEN.defaultDescription;
  const question = variant ? variant.optinQuestion : startQuestionText(s.ageThreshold);

  const choose = (answer: 'yes' | 'no') => {
    setStart(answer);
    track('step_complete', 'start');
    navigate('/q/1');
  };

  return (
    <Shell width="wide">
      <div className="animate-step-in">
        <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-x-16 lg:gap-y-10 lg:py-6">
          <section aria-labelledby="start-heading" className="text-center lg:text-left">
            <p className="inline-flex items-center gap-2 rounded-full bg-card px-3.5 py-1.5 text-sm font-semibold text-brand shadow-e1 ring-1 ring-line">
              <Icon name="sparkle" className="size-4 text-dawn" strokeWidth={2.2} />
              Free benefits check
            </p>
            <h1
              id="start-heading"
              ref={headingRef}
              tabIndex={-1}
              className="mx-auto mt-5 max-w-[16ch] font-display text-display font-semibold text-ink outline-none lg:mx-0"
            >
              {headline}
            </h1>
            <p className="mx-auto mt-5 max-w-[34ch] whitespace-pre-line text-[1.1875rem] leading-relaxed text-ink-2 sm:text-[1.3125rem] lg:mx-0">
              <WithAmount text={description} />
            </p>
            {!variant && <p className="mt-4 text-lg font-semibold text-ink">{START_SCREEN.prompt}</p>}
          </section>

          <section
            aria-labelledby="start-question"
            className="mx-auto w-full max-w-[30rem] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-w-none"
          >
            <div className="overflow-hidden rounded-hero bg-card shadow-e3 ring-1 ring-line">
              <HeroArt className="block h-20 w-full sm:h-28" />
              <div className="px-5 pb-6 pt-5 sm:px-8 sm:pb-8">
                <p id="start-question" className="text-center text-[1.375rem] font-semibold leading-snug text-ink sm:text-2xl">
                  {question}
                </p>
                <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4">
                  {START_SCREEN.options.map((o) => (
                    <ChoiceTile key={o.value} value={o.value} label={o.label} onChoose={() => choose(o.value)} />
                  ))}
                </div>
                <p className="mt-5 flex items-center justify-center gap-2 text-[0.9375rem] text-ink-2">
                  <Icon name="clock" className="size-4 text-brand" />
                  About 2 minutes &middot; Free to use
                </p>
              </div>
            </div>
          </section>

          <ul aria-label="Why people use this check" className="mx-auto grid w-full max-w-[30rem] gap-5 pt-2 lg:col-start-1 lg:row-start-2 lg:mx-0 lg:self-start lg:pt-0">
            {TRUST.map((t) => (
              <TrustItem key={t.title} {...t} />
            ))}
          </ul>
        </div>

        <section aria-labelledby="how-heading" className="mt-14 border-t border-line pt-10 sm:mt-20">
          <h2 id="how-heading" className="text-center font-display text-[1.75rem] font-semibold text-ink sm:text-[2rem]">
            How it works
          </h2>
          <ol className="mx-auto mt-8 grid max-w-[30rem] gap-4 md:max-w-none md:grid-cols-3 md:gap-6">
            {STEPS.map((step, i) => (
              <li key={step.title} className="relative rounded-card bg-card p-6 shadow-e1 ring-1 ring-line">
                <div className="flex items-center gap-3">
                  <span className="flex size-11 items-center justify-center rounded-full bg-brand-soft text-brand">
                    <Icon name={step.icon} className="size-5" />
                  </span>
                  <span className="text-sm font-semibold uppercase tracking-[0.14em] text-subtle">Step {i + 1}</span>
                </div>
                <h3 className="mt-4 text-lg font-semibold text-ink">{step.title}</h3>
                <p className="mt-1.5 text-ink-2">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </Shell>
  );
}

function TrustItem({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <li className="flex items-start gap-3.5 text-left">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-card text-brand shadow-e1 ring-1 ring-line">
        <Icon name={icon} className="size-5" />
      </span>
      <span>
        <span className="block font-semibold text-ink">{title}</span>
        <span className="block text-[0.9375rem] text-ink-2">{body}</span>
      </span>
    </li>
  );
}
