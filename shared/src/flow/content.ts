/**
 * Non-question funnel content: brand, start screen, headline variants, email and
 * contact step copy, consent text registry. Wording follows the reference funnel
 * (user decision 2026-11-14) with the brand name replaced by a neutral one.
 */

export const FUNNEL_ID = 'ssd-qualification' as const;
export const FUNNEL_VERSION = '1.0.0' as const;

/** Neutral placeholder brand (DECISIONS D-018). Not the reference brand. */
export const BRAND_NAME = 'Northlight Benefits Guide' as const;

/**
 * The benefit-amount claim is kept as in the reference by user decision.
 * `verified: false` means nobody on this project has checked the figure against SSA.
 * The user must verify it before launch (RISK R-18). Do not flip this flag in code review.
 */
export const BENEFIT_CLAIM = {
  amount: '$4,152',
  footnote: '*Maximum possible benefit per SSA. Individual amounts vary.',
  sourceUrl: 'https://www.ssa.gov/news/en/cola/factsheets/2026.html',
  verified: false,
} as const;

export const START_SCREEN = {
  defaultHeadline: 'Over 50 and Unemployed?',
  defaultDescription: `You may be eligible for up to ${BENEFIT_CLAIM.amount} every month in disability benefits`,
  prompt: 'Answer below to see if you qualify',
  /** `?f=<age>` overrides the age in the question, as in the reference. */
  defaultAgeThreshold: 40,
  minAgeThreshold: 18,
  maxAgeThreshold: 99,
  options: [
    { value: 'yes', label: 'YES' },
    { value: 'no', label: 'NO' },
  ],
  /** Both answers lead to the first question, as in the reference. */
  next: 'receiving_ben',
} as const;

export type StartAnswer = (typeof START_SCREEN.options)[number]['value'];
export const START_ANSWER_VALUES = ['yes', 'no'] as const satisfies readonly StartAnswer[];

/** Key under which the start-screen answer is stored in `lead_answers`. */
export const START_QUESTION_KEY = 'start_age_gate' as const;

export function startQuestionText(ageThreshold: number = START_SCREEN.defaultAgeThreshold): string {
  return `Are You ${ageThreshold} Years or Older?`;
}

/** Parses the `?f=` parameter. Anything that is not a whole number in range falls back to the default. */
export function parseAgeThreshold(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || !/^\d{1,3}$/.test(raw.trim())) {
    return START_SCREEN.defaultAgeThreshold;
  }
  const n = Number.parseInt(raw.trim(), 10);
  return n >= START_SCREEN.minAgeThreshold && n <= START_SCREEN.maxAgeThreshold
    ? n
    : START_SCREEN.defaultAgeThreshold;
}

export interface HeadlineVariant {
  /** Value stored on the lead and in funnel events, e.g. "p12". */
  readonly key: string;
  /** Numeric id used by the `?p=` URL parameter, identical to the reference. */
  readonly id: number;
  readonly headline: string;
  readonly description: string;
  readonly optinQuestion: string;
}

export const DEFAULT_VARIANT_KEY = 'default' as const;

/**
 * Disability-benefit headline variants from the reference, selected with `?p=<id>`.
 * Left out on purpose (defect fixes): car-accident variants, test variants, and the two
 * variants that name a third-party firm (ids 31, 33).
 */
export const HEADLINE_VARIANTS: readonly HeadlineVariant[] = [
  {
    key: 'p12',
    id: 12,
    headline: 'Over 50 & Unemployed?',
    description:
      'You may be eligible for up to $4,152 every month in disability benefits\n\nAnswer below to see if you qualify',
    optinQuestion: 'Are you 50 years or older?',
  },
  {
    key: 'p22',
    id: 22,
    headline: 'Over 50 and Struggling with Grocery Bills?',
    description:
      'You may be eligible for up to $4,152 every month in disability benefits.\nAnswer below to see if you qualify',
    optinQuestion: 'Are You 50 Years or Older?',
  },
  {
    key: 'p23',
    id: 23,
    headline: 'Over 50 and Struggling with Grocery Bills?',
    description:
      "You may be eligible for up to $4,152 every month in disability benefits if you can't work because of a health condition.",
    optinQuestion: 'Are You 50 Years or Older?',
  },
  {
    key: 'p24',
    id: 24,
    headline: 'Over 50 and Can’t Work Because of Your Health?',
    description:
      'You may be eligible for up to $4,152 every month in disability benefits.\n\nAnswer below to see if you qualify',
    optinQuestion: 'Are You 50 Years or Older?',
  },
  {
    key: 'p25',
    id: 25,
    headline: 'Over 50 and Your Health Forced You to Stop Working?',
    description:
      "You may be eligible for up to $4,152 every month in disability benefits if you can't work because of a health condition.",
    optinQuestion: 'Are you 50 years or older?',
  },
  {
    key: 'p26',
    id: 26,
    headline: 'Over 50 and Haven’t Been Able to Get Back to Work?',
    description:
      'You may be eligible for up to $4,152 every month in disability benefits Answer below to see if you qualify',
    optinQuestion: 'Are you 50 years or older?',
  },
  {
    key: 'p27',
    id: 27,
    headline: "Over 50 and Can't Work?",
    description:
      'You may be eligible for up to $4,152 every month in disability benefits. Answer below to see if you qualify',
    optinQuestion: 'Are You 50 Years or Older?',
  },
  {
    key: 'p28',
    id: 28,
    headline: 'Over 50 and Out of Work for Over a Year?',
    description:
      'You may be eligible for up to $4,152 every month in disability benefits Answer below to see if you qualify.',
    optinQuestion: 'Are You 50 Years or Older?',
  },
  {
    key: 'p29',
    id: 29,
    headline: 'Over 50 and Out of Work for More than 4 Months?',
    description:
      'You may be eligible for up to $4,152 every month in disability benefits Answer below to see if you qualify.',
    optinQuestion: 'Are You 50 Years or Older?',
  },
  {
    key: 'p30',
    id: 30,
    headline: "Over 40 and Can't Work?",
    description:
      "You may be eligible for up to $4,152 every month in disability benefits if you can't work because of a health condition.",
    optinQuestion: 'Are You 40 Years or Older?',
  },
  {
    key: 'p32',
    id: 32,
    headline: 'Over 50 and Out of Work for More than 4 Months?',
    description:
      "You may be eligible for up to $4,152 every month in disability benefits if you can't work because of a health condition.",
    optinQuestion: 'Are You 50 Years or Older?',
  },
];

export const VARIANT_KEYS: readonly string[] = [DEFAULT_VARIANT_KEY, ...HEADLINE_VARIANTS.map((v) => v.key)];

/** Resolves the `?p=` parameter. Unknown or malformed ids give `null` (default headline). */
export function findHeadlineVariant(raw: string | null | undefined): HeadlineVariant | null {
  if (raw === null || raw === undefined || !/^\d{1,4}$/.test(raw.trim())) return null;
  const id = Number.parseInt(raw.trim(), 10);
  return HEADLINE_VARIANTS.find((v) => v.id === id) ?? null;
}

export const EMAIL_STEP_COPY = {
  heading: `You're Pre-Qualified for Up to ${BENEFIT_CLAIM.amount}/Month!`,
  subheading: 'Enter your email to get your results now!',
  prompt: 'Where should we send them?',
  placeholder: 'Your email address',
  submitLabel: 'Send My Results',
  notice: '*Not available to California residents',
} as const;

export const CONTACT_SUBMIT_LABEL = 'See What I Am Eligible For' as const;

export const CONTACT_STEP_COPY = {
  heading: 'Final step: Enter your contact info to see how much you qualify for',
  firstNamePlaceholder: 'Your first name',
  lastNamePlaceholder: 'Your last name',
  phonePlaceholder: 'Your mobile number',
  phoneHelp: "We'll send updates about your application to this number.",
  submitLabel: CONTACT_SUBMIT_LABEL,
} as const;

export const DISCLAIMER_TEXT =
  `${BRAND_NAME} is a private entity and is not affiliated with, endorsed by, or associated with the U.S. government or the Social Security Administration (SSA). ` +
  'We operate independently to connect individuals seeking Social Security Benefits with experienced law firms and advocates. ' +
  'Our role is solely that of a broker, facilitating these connections to assist claimants in navigating the Social Security benefits process.';

export const IMPORTANT_NOTICE_TEXT =
  'Important Notice: The information provided on this website is for general informational purposes only and should not be construed as legal advice. ' +
  'While we strive to ensure the accuracy and completeness of the content, we make no guarantees regarding its currentness or applicability to your specific situation.';

// ---------------------------------------------------------------------------
// Consent registry. The server resolves text by type + version and stores the
// full text, its SHA-256, IP, user agent and timestamp in D1 (`consents`).
// No TrustedForm / Jornaya (user decision): this record is the only evidence.
// ---------------------------------------------------------------------------

export const CONSENT_TYPES = ['contact_tcpa'] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];

export interface ConsentDefinition {
  readonly type: ConsentType;
  readonly version: string;
  readonly required: boolean;
  /** How consent is given. `submit_click`: the disclosure sits next to the submit button, as in the reference. */
  readonly mechanism: 'submit_click';
  readonly text: string;
  /** DRAFT until a lawyer signs off. */
  readonly legalReviewed: boolean;
}

/**
 * Reference wording with two changes: brand name, and the button name now matches the
 * actual button (the reference says 'Continue' while the button says something else).
 */
export const CONSENT_REGISTRY: readonly ConsentDefinition[] = [
  {
    type: 'contact_tcpa',
    version: '2026-11-14',
    required: true,
    mechanism: 'submit_click',
    text:
      `By clicking '${CONTACT_SUBMIT_LABEL}', I am providing my ESIGN signature and express written consent to ${BRAND_NAME} and disability firms and partners ` +
      `to contact me via calls and SMS using automated technology. I agree to ${BRAND_NAME}'s privacy policy and terms.`,
    legalReviewed: false,
  },
];

export function getConsentDefinition(type: string, version: string): ConsentDefinition | undefined {
  return CONSENT_REGISTRY.find((c) => c.type === type && c.version === version);
}

/** The version the UI must show and submit for a consent type (latest entry wins). */
export function currentConsent(type: ConsentType): ConsentDefinition {
  const matches = CONSENT_REGISTRY.filter((c) => c.type === type);
  const latest = matches[matches.length - 1];
  if (!latest) throw new Error(`No consent text registered for "${type}"`);
  return latest;
}

export interface ConsentInput {
  readonly type: string;
  readonly granted: boolean;
  readonly text_version: string;
}

export type ConsentCheck =
  | { readonly ok: true; readonly resolved: readonly ConsentDefinition[] }
  | { readonly ok: false; readonly missing: readonly ConsentType[]; readonly unknown: readonly string[] };

/**
 * Every required consent must be present, granted, and refer to a registered version.
 * A failure maps to HTTP 422 CONSENT_REQUIRED on the server.
 */
export function checkRequiredConsents(consents: readonly ConsentInput[]): ConsentCheck {
  const resolved: ConsentDefinition[] = [];
  const unknown: string[] = [];
  for (const c of consents) {
    const def = getConsentDefinition(c.type, c.text_version);
    if (!def) unknown.push(`${c.type}@${c.text_version}`);
    else if (c.granted) resolved.push(def);
  }
  const requiredTypes = [...new Set(CONSENT_REGISTRY.filter((c) => c.required).map((c) => c.type))];
  const missing = requiredTypes.filter((t) => !resolved.some((r) => r.type === t));
  if (missing.length > 0 || unknown.length > 0) return { ok: false, missing, unknown };
  return { ok: true, resolved };
}
