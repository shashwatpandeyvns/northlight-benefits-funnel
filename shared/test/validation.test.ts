import { describe, expect, it } from 'vitest';
import {
  EMAIL_ERRORS,
  NAME_ERRORS,
  PHONE_ERRORS,
  formatPhoneAsYouType,
  isValidEmail,
  isValidUsPhone,
  normalizeEmail,
  normalizeName,
  normalizeUsPhone,
} from '../src/index';

describe('normalizeUsPhone', () => {
  // Inputs the reference accepted (docs/reverse-engineering/REPORT.md, raw capture phoneCases).
  it.each([
    ['5550100100', '+15550100100', '(555) 010-0100'],
    ['(555) 010-0100', '+15550100100', '(555) 010-0100'],
    ['555-010-0100', '+15550100100', '(555) 010-0100'],
    ['555.010.0100', '+15550100100', '(555) 010-0100'],
    [' 555 010 0100 ', '+15550100100', '(555) 010-0100'],
    ['15550100100', '+15550100100', '(555) 010-0100'],
    ['1 (555) 010-0100', '+15550100100', '(555) 010-0100'],
    ['+1 555 010 0100', '+15550100100', '(555) 010-0100'],
    ['+15550100100', '+15550100100', '(555) 010-0100'],
  ])('accepts %s', (input, e164, display) => {
    const r = normalizeUsPhone(input);
    expect(r).toEqual({ ok: true, e164, national: e164.slice(2), display });
    expect(isValidUsPhone(input)).toBe(true);
  });

  it.each([
    ['555'],
    ['5550100'],
    ['555010010'],
    ['+5550100100'], // "+" needs the 11-digit form, as in the reference validator
  ])('rejects %s as invalid', (input) => {
    expect(normalizeUsPhone(input)).toEqual({ ok: false, code: 'invalid', message: PHONE_ERRORS.invalid });
  });

  it.each([[''], ['   '], ['abcdefghij'], ['()-']])('reports "%s" as required', (input) => {
    expect(normalizeUsPhone(input)).toEqual({ ok: false, code: 'required', message: PHONE_ERRORS.required });
  });

  describe('reference defect: digits were silently dropped', () => {
    it('rejects 11 digits that do not start with 1 instead of dropping the first digit', () => {
      // The reference accepted this and stored (255) 501-0010.
      const r = normalizeUsPhone('25550100100');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe('invalid');
    });

    it('rejects 12 digits instead of truncating to the first 10', () => {
      // The reference accepted this as (555) 010-0100.
      expect(normalizeUsPhone('555010010099').ok).toBe(false);
    });

    it('rejects 11 digits starting with 0', () => {
      expect(normalizeUsPhone('05550100100').ok).toBe(false);
    });

    it('never returns a number whose digits differ from the input digits', () => {
      const inputs = ['5550100100', '15550100100', '+1 (212) 555-0199', '2125550199'];
      for (const input of inputs) {
        const r = normalizeUsPhone(input);
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        const digits = input.replace(/\D/g, '');
        expect(digits.endsWith(r.national)).toBe(true);
        expect(digits.length - r.national.length).toBeLessThanOrEqual(1);
        if (digits.length === 11) expect(digits[0]).toBe('1');
      }
    });
  });

  it('error messages are the reference messages', () => {
    expect(PHONE_ERRORS).toEqual({ required: 'Required', invalid: 'Enter a valid phone number' });
  });
});

describe('formatPhoneAsYouType', () => {
  // Display values observed on the reference for partial input.
  it.each([
    ['', ''],
    ['5', '(5'],
    ['555', '(555'],
    ['5550', '(555) 0'],
    ['5550100', '(555) 010-0'],
    ['555010010', '(555) 010-010'],
    ['5550100100', '(555) 010-0100'],
    ['555-010-0100', '(555) 010-0100'],
    ['15550100100', '+1 (555) 010-0100'],
    ['+1 555 010 0100', '+1 (555) 010-0100'],
    ['abc', ''],
  ])('%s -> %s', (input, display) => {
    expect(formatPhoneAsYouType(input)).toBe(display);
  });

  it('keeps every digit of over-long input visible (no truncation)', () => {
    expect(formatPhoneAsYouType('25550100100')).toBe('25550100100');
    expect(formatPhoneAsYouType('555010010099')).toBe('555010010099');
    expect(formatPhoneAsYouType('155501001001')).toBe('155501001001');
  });

  it('formatted complete numbers still validate', () => {
    expect(normalizeUsPhone(formatPhoneAsYouType('5550100100')).ok).toBe(true);
    expect(normalizeUsPhone(formatPhoneAsYouType('15550100100')).ok).toBe(true);
  });
});

describe('normalizeEmail', () => {
  it.each([
    ['test+re@example.com', 'test+re@example.com'],
    ['  Ada.Lovelace@Example.COM  ', 'ada.lovelace@example.com'],
    ['a@b.co', 'a@b.co'],
    ['first.last@sub.domain.org', 'first.last@sub.domain.org'],
  ])('accepts %s', (input, email) => {
    expect(normalizeEmail(input)).toEqual({ ok: true, email });
    expect(isValidEmail(input)).toBe(true);
  });

  it.each([[''], ['   '], ['\t\n']])('reports "%s" as required', (input) => {
    expect(normalizeEmail(input)).toEqual({ ok: false, code: 'required', message: EMAIL_ERRORS.required });
  });

  // Includes the inputs the reference only caught through the browser's native check.
  it.each([
    ['abc'],
    ['a@b'],
    ['a@b.'],
    ['test+re@example'],
    ['test re@example.com'],
    ['@example.com'],
    ['a@@example.com'],
    ['a@example.com b'],
    [`${'a'.repeat(250)}@example.com`],
  ])('rejects %s as invalid', (input) => {
    expect(normalizeEmail(input)).toEqual({ ok: false, code: 'invalid', message: EMAIL_ERRORS.invalid });
  });

  it('error messages are the reference messages', () => {
    expect(EMAIL_ERRORS).toEqual({
      required: 'This is a required field',
      invalid: 'Please enter a valid email address',
    });
  });
});

describe('normalizeName', () => {
  it.each(['<script>alert(1)</script>', "Robert'); DROP TABLE leads;--", '=HYPERLINK("x")', '@SUM(1)', '+1 555', 'Demo22', '-Ada'])('rejects unsafe name %s', (input) => {
    const r = normalizeName(input);
    expect(r.ok).toBe(false);
  });
  it.each(["O'Brien", 'Mary-Ann', 'José', 'Zoë Smith', 'St. John', 'Nguyễn', 'D’Arcy'])('accepts real name %s', (input) => {
    expect(normalizeName(input).ok).toBe(true);
  });
  it('trims and collapses whitespace', () => {
    expect(normalizeName('  Mary   Ann ')).toEqual({ ok: true, name: 'Mary Ann' });
  });
  it.each([[''], ['   ']])('rejects "%s" as required', (input) => {
    expect(normalizeName(input)).toEqual({ ok: false, code: 'required', message: NAME_ERRORS.required });
  });
  it('rejects names over 80 characters', () => {
    const r = normalizeName('x'.repeat(81));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('tooLong');
  });
  it('keeps apostrophes, hyphens and non-ASCII letters', () => {
    expect(normalizeName("O'Brien-Núñez")).toEqual({ ok: true, name: "O'Brien-Núñez" });
  });
});
