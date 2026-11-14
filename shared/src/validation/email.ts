/**
 * Email validation, same rule and messages as the reference:
 * trimmed, non-empty, and matching one "local@domain.tld" shape with no whitespace.
 * The server uses this same function, so there is no reliance on the browser's
 * native `type="email"` check (the reference leaned on it for some inputs).
 */

export const EMAIL_ERRORS = {
  required: 'This is a required field',
  invalid: 'Please enter a valid email address',
} as const;

export type EmailErrorCode = keyof typeof EMAIL_ERRORS;

export const EMAIL_MAX_LENGTH = 254;

export type EmailResult =
  | { readonly ok: true; readonly email: string }
  | { readonly ok: false; readonly code: EmailErrorCode; readonly message: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: string): EmailResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return { ok: false, code: 'required', message: EMAIL_ERRORS.required };
  }
  if (trimmed.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(trimmed)) {
    return { ok: false, code: 'invalid', message: EMAIL_ERRORS.invalid };
  }
  return { ok: true, email: trimmed.toLowerCase() };
}

export function isValidEmail(input: string): boolean {
  return normalizeEmail(input).ok;
}
