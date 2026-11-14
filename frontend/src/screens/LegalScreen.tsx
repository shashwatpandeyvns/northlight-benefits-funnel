import { BRAND_NAME } from '@funnel/shared';
import { goBack } from '../lib/router';
import { Icon } from '../components/icons';
import { BackButton, Callout, Shell, useHeadingFocus } from '../components/ui';

const DRAFT = 'DRAFT - not legal advice';

const CONTENT = {
  privacy: {
    title: 'Privacy Policy',
    intro: `${BRAND_NAME} will describe here what information it collects through this form, why, who receives it, how long it is kept, and how to ask for access or deletion.`,
    outline: [
      ['What we collect', 'Your answers to the questions, your email, name and phone number, and basic technical data such as the browser you used.'],
      ['Why we collect it', 'To connect you with disability firms and partners who may contact you about next steps.'],
      ['Who receives it', 'Disability firms and partners you agree to be contacted by, and the service providers that host this site.'],
      ['How long we keep it', 'The retention period and how deletion works.'],
      ['Your choices', 'How to ask for a copy of your data, a correction, or deletion.'],
    ],
  },
  terms: {
    title: 'Terms of Use',
    intro: `${BRAND_NAME} will describe here the terms for using this site and for being contacted by its partners.`,
    outline: [
      ['About this service', `${BRAND_NAME} is a private company. It is not part of, or endorsed by, the Social Security Administration.`],
      ['No legal advice', 'Information on this site is general and is not legal advice.'],
      ['Being contacted', 'How and when partners may call or text you, and how to stop it.'],
      ['Limits and changes', 'What we are and are not responsible for, and how these terms may change.'],
    ],
  },
} as const;

export function LegalScreen({ kind }: { kind: 'privacy' | 'terms' }) {
  const page = CONTENT[kind];
  const headingRef = useHeadingFocus<HTMLHeadingElement>();
  return (
    <Shell width="prose">
      <article className="animate-step-in">
        <BackButton onClick={() => goBack('/')} />
        <p role="note" className="inline-flex items-center rounded-full bg-dawn-soft px-3.5 py-1.5 text-sm font-semibold text-ink ring-1 ring-dawn/50">
          {DRAFT}
        </p>
        <h1 ref={headingRef} tabIndex={-1} className="mt-4 font-display text-title font-semibold text-ink outline-none">
          {page.title}
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-ink-2">Placeholder text. {page.intro}</p>

        <div className="mt-8 rounded-card bg-card p-5 shadow-e1 ring-1 ring-line sm:p-7">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
            <Icon name="list" className="size-5 text-brand" />
            The final version will cover
          </h2>
          <dl className="mt-4 divide-y divide-line">
            {page.outline.map(([term, desc]) => (
              <div key={term} className="py-4 first:pt-1 last:pb-0">
                <dt className="font-semibold text-ink">{term}</dt>
                <dd className="mt-1 text-ink-2">{desc}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="mt-6">
          <Callout icon="alert" tone="dawn">
            This page has not been reviewed by a lawyer and must be replaced before the form is used with real visitors.
          </Callout>
        </div>
      </article>
    </Shell>
  );
}
