import { describe, expect, it } from 'vitest';
import {
  AIRTABLE_FIELDS,
  BENEFIT_CLAIM,
  BRAND_NAME,
  CONSENT_REGISTRY,
  CONTACT_SUBMIT_LABEL,
  FUNNEL_EVENT_NAMES,
  HEADLINE_VARIANTS,
  META_EVENT_KEYS,
  META_USER_DATA_KEYS,
  OUTBOX_DESTINATIONS,
  QUESTIONS,
  checkRequiredConsents,
  currentConsent,
  eventIdFromIdempotencyKey,
  findHeadlineVariant,
  funnelEventsBatchSchema,
  idempotencyKeySchema,
  leadSubmissionSchema,
  normalizeContact,
  parseAgeThreshold,
  startQuestionText,
} from '../src/index';
import type { LeadSubmission } from '../src/index';

const consent = currentConsent('contact_tcpa');

function validBody(): LeadSubmission {
  return {
    funnel_id: 'ssd-qualification',
    funnel_version: '1.0.0',
    variant: 'default',
    start: { answer: 'yes', age_threshold: 40 },
    answers: [
      { question_id: 'receiving_ben', value: 'none' },
      { question_id: 'page_sm72h5', value: 'gt_20_hours' },
      { question_id: 'fiveyearwork', value: 'gt_6_years' },
      { question_id: 'outofwork', value: 'no' },
      { question_id: 'visit', value: 'yes' },
      { question_id: 'page_igxwft', value: 'yes' },
      { question_id: 'attorney', value: 'yes' },
      { question_id: 'attorneyfirm', value: 'other_none' },
      { question_id: 'page_9rrpa3', value: 'no' },
      { question_id: 'page_1kwm6b', value: 'female' },
      { question_id: 'page_uhs14w', value: '55_63' },
      { question_id: 'page_8w2qbu', value: 'married' },
    ],
    contact: {
      email: ' Ada@Example.com ',
      first_name: ' Ada ',
      last_name: 'Example',
      phone: '(555) 010-0100',
    },
    consents: [{ type: 'contact_tcpa', granted: true, text_version: consent.version }],
    attribution: {
      utm_source: 'facebook',
      utm_medium: 'paid',
      utm_campaign: 'c1',
      fbclid: null,
      fbp: 'fb.1.1700000000000.123',
      landing_url: 'https://example.workers.dev/',
      referrer: null,
    },
    client: {
      started_at: '2026-11-14T10:00:00.000Z',
      submitted_at: '2026-11-14T10:01:10.000Z',
      page_url: 'https://example.workers.dev/contact',
    },
    hp: '',
  };
}

function issuePaths(body: unknown): string[] {
  const r = leadSubmissionSchema.safeParse(body);
  if (r.success) return [];
  return r.error.issues.map((i) => i.path.join('.'));
}

describe('leadSubmissionSchema', () => {
  it('accepts a valid submission (attorney = yes is a valid, non-disqualifying path)', () => {
    const r = leadSubmissionSchema.safeParse(validBody());
    expect(r.success).toBe(true);
  });

  it('rejects unknown top-level and nested keys', () => {
    expect(issuePaths({ ...validBody(), extra: 1 })).not.toHaveLength(0);
    const nested = validBody() as unknown as { contact: Record<string, unknown> };
    nested.contact.postal_code = '00000';
    expect(leadSubmissionSchema.safeParse(nested).success).toBe(false);
  });

  it('rejects a wrong funnel id or version', () => {
    expect(issuePaths({ ...validBody(), funnel_id: 'other' })).toContain('funnel_id');
    expect(issuePaths({ ...validBody(), funnel_version: '9.9.9' })).toContain('funnel_version');
  });

  it('rejects an unknown headline variant', () => {
    expect(issuePaths({ ...validBody(), variant: 'p1' })).toContain('variant');
    expect(leadSubmissionSchema.safeParse({ ...validBody(), variant: 'p12' }).success).toBe(true);
  });

  it('rejects an answer list that is not a complete walk of the flow', () => {
    const body = validBody();
    const truncated = { ...body, answers: body.answers.slice(0, 5) };
    expect(issuePaths(truncated).some((p) => p.startsWith('answers'))).toBe(true);

    const wrongValue = { ...body, answers: [{ question_id: 'receiving_ben', value: 'nope' }] };
    expect(issuePaths(wrongValue).some((p) => p.startsWith('answers'))).toBe(true);

    const unknownQuestion = { ...body, answers: [{ question_id: 'age_40_plus', value: 'yes' }] };
    expect(leadSubmissionSchema.safeParse(unknownQuestion).success).toBe(false);
  });

  it.each([
    ['email', 'a@b'],
    ['email', ''],
    ['phone', '25550100100'],
    ['phone', '555'],
    ['first_name', '   '],
    ['last_name', ''],
  ])('rejects contact.%s = "%s"', (field, value) => {
    const body = validBody();
    const contact = { ...body.contact, [field]: value };
    expect(issuePaths({ ...body, contact })).toContain(`contact.${field}`);
  });

  it('rejects malformed timestamps and out-of-range age thresholds', () => {
    const body = validBody();
    expect(issuePaths({ ...body, client: { ...body.client, started_at: 'yesterday' } })).toContain(
      'client.started_at',
    );
    expect(issuePaths({ ...body, start: { answer: 'yes', age_threshold: 7 } })).toContain('start.age_threshold');
    expect(issuePaths({ ...body, start: { answer: 'maybe', age_threshold: 40 } })).toContain('start.answer');
  });

  it('rejects over-long attribution values', () => {
    const body = validBody();
    const attribution = { ...body.attribution, utm_campaign: 'x'.repeat(513) };
    expect(issuePaths({ ...body, attribution })).toContain('attribution.utm_campaign');
  });

  it('leaves consent enforcement to checkRequiredConsents (shape only here)', () => {
    const body = validBody();
    expect(leadSubmissionSchema.safeParse({ ...body, consents: [] }).success).toBe(true);
    expect(checkRequiredConsents([]).ok).toBe(false);
  });
});

describe('normalizeContact', () => {
  it('lowercases email, trims names and converts the phone to E.164', () => {
    const parsed = leadSubmissionSchema.parse(validBody());
    expect(normalizeContact(parsed.contact)).toEqual({
      email: 'ada@example.com',
      first_name: 'Ada',
      last_name: 'Example',
      phone_e164: '+15550100100',
    });
  });

  it('gives the same result for differently formatted input (dedupe relies on this)', () => {
    const a = normalizeContact({ email: 'ADA@example.com', first_name: 'Ada', last_name: 'E', phone: '5550100100' });
    const b = normalizeContact({
      email: ' ada@EXAMPLE.com',
      first_name: 'Ada',
      last_name: 'E',
      phone: '+1 (555) 010-0100',
    });
    expect(a).toEqual(b);
  });

  it('throws on unvalidated input rather than storing garbage', () => {
    expect(() => normalizeContact({ email: 'x', first_name: 'a', last_name: 'b', phone: '1' })).toThrow();
  });
});

describe('consent registry', () => {
  it('has one required contact consent, not yet legally reviewed', () => {
    expect(consent.required).toBe(true);
    expect(consent.legalReviewed).toBe(false);
    expect(consent.mechanism).toBe('submit_click');
  });

  it('text names the real button and the neutral brand, not the reference brand', () => {
    expect(consent.text).toContain(`By clicking '${CONTACT_SUBMIT_LABEL}'`);
    expect(consent.text).not.toContain("'Continue'");
    expect(consent.text).toContain(BRAND_NAME);
    for (const c of CONSENT_REGISTRY) expect(c.text).not.toMatch(/Disability Path/i);
  });

  it('accepts a granted current consent', () => {
    const r = checkRequiredConsents([{ type: 'contact_tcpa', granted: true, text_version: consent.version }]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.resolved[0]!.text).toBe(consent.text);
  });

  it('rejects missing, declined and unknown-version consents', () => {
    expect(checkRequiredConsents([])).toMatchObject({ ok: false, missing: ['contact_tcpa'] });
    expect(
      checkRequiredConsents([{ type: 'contact_tcpa', granted: false, text_version: consent.version }]),
    ).toMatchObject({ ok: false, missing: ['contact_tcpa'] });
    expect(
      checkRequiredConsents([{ type: 'contact_tcpa', granted: true, text_version: '1999-01-01' }]),
    ).toMatchObject({ ok: false, unknown: ['contact_tcpa@1999-01-01'] });
  });
});

describe('start screen and headline variants', () => {
  it('parses ?f= safely', () => {
    expect(parseAgeThreshold(null)).toBe(40);
    expect(parseAgeThreshold('60')).toBe(60);
    expect(parseAgeThreshold('0')).toBe(40);
    expect(parseAgeThreshold('500')).toBe(40);
    expect(parseAgeThreshold('<b>')).toBe(40);
    expect(startQuestionText(60)).toBe('Are You 60 Years or Older?');
    expect(startQuestionText()).toBe('Are You 40 Years or Older?');
  });

  it('resolves ?p= to disability variants only', () => {
    expect(findHeadlineVariant('12')?.headline).toBe('Over 50 & Unemployed?');
    expect(findHeadlineVariant('30')?.optinQuestion).toBe('Are You 40 Years or Older?');
    // car-accident, test and third-party-brand variants of the reference are not carried over
    for (const id of ['1', '9', '100', '21', '31', '33']) expect(findHeadlineVariant(id)).toBeNull();
    expect(findHeadlineVariant('abc')).toBeNull();
    expect(findHeadlineVariant(null)).toBeNull();
  });

  it('no variant mentions car accidents or another brand', () => {
    for (const v of HEADLINE_VARIANTS) {
      expect(`${v.headline} ${v.description}`).not.toMatch(/accident|Fortis|test/i);
    }
  });

  it('benefit claim is flagged as unverified', () => {
    expect(BENEFIT_CLAIM.verified).toBe(false);
    expect(BENEFIT_CLAIM.amount).toBe('$4,152');
  });
});

describe('ids and events', () => {
  it('validates the Idempotency-Key and derives the shared event id', () => {
    const key = '3f2b8c1e-5d4a-4f6b-9c7d-1a2b3c4d5e6f';
    expect(idempotencyKeySchema.safeParse(key).success).toBe(true);
    expect(idempotencyKeySchema.safeParse('not-a-uuid').success).toBe(false);
    expect(eventIdFromIdempotencyKey(key.toUpperCase())).toBe(`lead-${key}`);
  });

  it('accepts a funnel event batch and rejects answer values / unknown fields', () => {
    const batch = {
      session_id: '3f2b8c1e-5d4a-4f6b-9c7d-1a2b3c4d5e6f',
      funnel_id: 'ssd-qualification',
      funnel_version: '1.0.0',
      variant: 'default',
      events: [{ name: 'step_view', step_key: 'attorney', step_index: 10, at: '2026-11-14T10:00:01.000Z' }],
    };
    expect(funnelEventsBatchSchema.safeParse(batch).success).toBe(true);
    const withAnswer = { ...batch, events: [{ ...batch.events[0], value: 'yes' }] };
    expect(funnelEventsBatchSchema.safeParse(withAnswer).success).toBe(false);
    const badName = { ...batch, events: [{ ...batch.events[0], name: 'disqualified_view' }] };
    expect(funnelEventsBatchSchema.safeParse(badName).success).toBe(false);
    expect(FUNNEL_EVENT_NAMES).not.toContain('disqualified_view');
  });
});

describe('outbound allowlists keep sensitive answers inside D1', () => {
  it('destinations include the Airtable mirror', () => {
    expect([...OUTBOX_DESTINATIONS].sort()).toEqual(['airtable_sync', 'meta_capi', 'webhook']);
  });

  it('Airtable fields contain no question data key or question id', () => {
    const forbidden = new Set<string>([...QUESTIONS.map((q) => q.id), ...QUESTIONS.map((q) => q.dataKey)]);
    for (const field of AIRTABLE_FIELDS) expect(forbidden.has(field)).toBe(false);
    expect(AIRTABLE_FIELDS).toContain('attorney_flag');
    expect(AIRTABLE_FIELDS).not.toContain('attorney_firm');
  });

  it('Meta allowlist has no contact or answer keys', () => {
    const keys = [...META_EVENT_KEYS, ...META_USER_DATA_KEYS] as string[];
    for (const k of ['em', 'ph', 'fn', 'ln', 'external_id', 'custom_data', 'zp', 'ge', 'db']) {
      expect(keys).not.toContain(k);
    }
  });
});
