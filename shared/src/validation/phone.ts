/**
 * US phone validation and formatting.
 *
 * Same acceptance rule as the reference: 10 digits, or 11 digits starting with 1.
 * A leading "+" requires the 11-digit form. No area-code plausibility check (the
 * reference has none).
 *
 * Fixed reference defect: the reference input mask silently dropped digits, so
 * "25550100100" was accepted as (255) 501-0010 and 12-digit input was truncated.
 * Here nothing is ever dropped: wrong-length input is rejected, and the formatter
 * leaves over-long input visibly unformatted.
 */

export const PHONE_ERRORS = {
  required: 'Required',
  invalid: 'Enter a valid phone number',
} as const;

export type PhoneErrorCode = keyof typeof PHONE_ERRORS;

export type PhoneResult =
  | {
      readonly ok: true;
      /** "+15550100100" */
      readonly e164: string;
      /** "5550100100" */
      readonly national: string;
      /** "(555) 010-0100" */
      readonly display: string;
    }
  | { readonly ok: false; readonly code: PhoneErrorCode; readonly message: string };

const fail = (code: PhoneErrorCode): PhoneResult => ({ ok: false, code, message: PHONE_ERRORS[code] });

export function digitsOnly(input: string): string {
  return input.replace(/\D/g, '');
}

function formatNational(national: string): string {
  return `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
}

export function normalizeUsPhone(input: string): PhoneResult {
  const digits = digitsOnly(input);
  if (digits.length === 0) return fail('required');

  const hasPlus = input.includes('+');
  let national: string;
  if (digits.length === 11 && digits.startsWith('1')) {
    national = digits.slice(1);
  } else if (digits.length === 10 && !hasPlus) {
    national = digits;
  } else {
    return fail('invalid');
  }
  return { ok: true, e164: `+1${national}`, national, display: formatNational(national) };
}

export function isValidUsPhone(input: string): boolean {
  return normalizeUsPhone(input).ok;
}

/**
 * As-you-type display formatting for the phone field.
 * "555" -> "(555", "5550100" -> "(555) 010-0", "15550100100" -> "+1 (555) 010-0100".
 * Input with too many digits is returned as plain digits: nothing is truncated,
 * so validation rejects it and the visitor can see what they typed.
 */
export function formatPhoneAsYouType(input: string): string {
  const digits = digitsOnly(input);
  if (digits.length === 0) return '';

  let prefix = '';
  let national = digits;
  if (digits.length === 11 && digits.startsWith('1')) {
    prefix = '+1 ';
    national = digits.slice(1);
  } else if (digits.length > 10) {
    return digits;
  }

  if (national.length <= 3) return `${prefix}(${national}`;
  if (national.length <= 6) return `${prefix}(${national.slice(0, 3)}) ${national.slice(3)}`;
  return `${prefix}(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
}
