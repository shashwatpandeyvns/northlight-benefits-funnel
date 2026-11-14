import { z } from 'zod';
import {
  CONSENT_TYPES,
  FUNNEL_ID,
  FUNNEL_VERSION,
  START_ANSWER_VALUES,
  START_SCREEN,
  VARIANT_KEYS,
} from '../flow/content';
import { validateAnswerPath } from '../flow/engine';
import { QUESTION_IDS } from '../flow/types';
import { normalizeEmail } from '../validation/email';
import { normalizeName } from '../validation/name';
import { normalizeUsPhone } from '../validation/phone';

/**
 * Request body of POST /api/leads (contract v1, see docs/API_SPEC.md).
 * Strict everywhere: unknown keys are rejected.
 * Shape-level only: required-consent enforcement (`checkRequiredConsents`), honeypot,
 * fill-time and Turnstile checks are separate server steps with their own error codes.
 */

export const MAX_ATTRIBUTION_LENGTH = 512;

const attributionValue = z.string().max(MAX_ATTRIBUTION_LENGTH).nullable().optional();

export const attributionSchema = z.strictObject({
  utm_source: attributionValue,
  utm_medium: attributionValue,
  utm_campaign: attributionValue,
  utm_content: attributionValue,
  utm_term: attributionValue,
  fbclid: attributionValue,
  gclid: attributionValue,
  fbp: attributionValue,
  fbc: attributionValue,
  landing_url: attributionValue,
  referrer: attributionValue,
});

export const answerSchema = z.strictObject({
  question_id: z.enum(QUESTION_IDS),
  value: z.string().min(1).max(64),
});

export const answersSchema = z
  .array(answerSchema)
  .min(1)
  .max(QUESTION_IDS.length)
  .superRefine((answers, ctx) => {
    const result = validateAnswerPath(answers);
    if (!result.ok) {
      ctx.addIssue({
        code: 'custom',
        message: result.error.message,
        path: [Math.min(result.error.index, Math.max(answers.length - 1, 0))],
        params: { answerPathError: result.error.code },
      });
    }
  });

export const startSchema = z.strictObject({
  answer: z.enum(START_ANSWER_VALUES),
  age_threshold: z.number().int().min(START_SCREEN.minAgeThreshold).max(START_SCREEN.maxAgeThreshold),
});

export const contactSchema = z.strictObject({
  email: z
    .string()
    .max(320)
    .superRefine((value, ctx) => {
      const r = normalizeEmail(value);
      if (!r.ok) ctx.addIssue({ code: 'custom', message: r.message, params: { field: r.code } });
    }),
  first_name: z
    .string()
    .max(200)
    .superRefine((value, ctx) => {
      const r = normalizeName(value);
      if (!r.ok) ctx.addIssue({ code: 'custom', message: r.message, params: { field: r.code } });
    }),
  last_name: z
    .string()
    .max(200)
    .superRefine((value, ctx) => {
      const r = normalizeName(value);
      if (!r.ok) ctx.addIssue({ code: 'custom', message: r.message, params: { field: r.code } });
    }),
  phone: z
    .string()
    .max(40)
    .superRefine((value, ctx) => {
      const r = normalizeUsPhone(value);
      if (!r.ok) ctx.addIssue({ code: 'custom', message: r.message, params: { field: r.code } });
    }),
});

export const consentSchema = z.strictObject({
  type: z.enum(CONSENT_TYPES),
  granted: z.boolean(),
  text_version: z.string().min(1).max(32),
});

export const clientMetaSchema = z.strictObject({
  started_at: z.iso.datetime(),
  submitted_at: z.iso.datetime(),
  page_url: z.string().max(MAX_ATTRIBUTION_LENGTH),
});

export const leadSubmissionSchema = z.strictObject({
  funnel_id: z.literal(FUNNEL_ID),
  funnel_version: z.literal(FUNNEL_VERSION),
  /** Headline variant key ("default", "p12", ...). */
  variant: z.string().refine((v) => VARIANT_KEYS.includes(v), { message: 'Unknown headline variant' }),
  start: startSchema,
  answers: answersSchema,
  contact: contactSchema,
  consents: z.array(consentSchema).max(CONSENT_TYPES.length),
  attribution: attributionSchema,
  client: clientMetaSchema,
  turnstile_token: z.string().max(4096).optional(),
  /** Honeypot. Must be empty; a non-empty value is answered with 403 BOT_CHECK_FAILED, not 422. */
  hp: z.string().max(200).optional(),
});

export type LeadSubmission = z.infer<typeof leadSubmissionSchema>;
export type LeadAttribution = z.infer<typeof attributionSchema>;
export type LeadContactInput = z.infer<typeof contactSchema>;

export interface NormalizedContact {
  readonly email: string;
  readonly first_name: string;
  readonly last_name: string;
  readonly phone_e164: string;
}

/**
 * Canonical contact values for storage and for the dedupe key.
 * Call only on a body that already passed `leadSubmissionSchema`.
 */
export function normalizeContact(contact: LeadContactInput): NormalizedContact {
  const email = normalizeEmail(contact.email);
  const first = normalizeName(contact.first_name);
  const last = normalizeName(contact.last_name);
  const phone = normalizeUsPhone(contact.phone);
  if (!email.ok || !first.ok || !last.ok || !phone.ok) {
    throw new Error('normalizeContact called with an unvalidated contact');
  }
  return { email: email.email, first_name: first.name, last_name: last.name, phone_e164: phone.e164 };
}

/** `Idempotency-Key` header: a UUID generated once per funnel session by the client. */
export const idempotencyKeySchema = z.uuid();

export const EVENT_ID_PREFIX = 'lead-';

/** Shared by the browser Pixel (`eventID`) and the server CAPI event (`event_id`). */
export function eventIdFromIdempotencyKey(idempotencyKey: string): string {
  return `${EVENT_ID_PREFIX}${idempotencyKey.toLowerCase()}`;
}
