/** First / last name: required after trimming (whitespace-only is rejected, as in the reference). */

export const NAME_ERRORS = {
  required: 'Required',
  tooLong: 'Must be 80 characters or fewer',
  invalidChars: 'Use letters, spaces, hyphens, apostrophes or periods only',
} as const;

export type NameErrorCode = keyof typeof NAME_ERRORS;

export const NAME_MAX_LENGTH = 80;

/**
 * Hardening beyond the reference: names are letters (any script), spaces, hyphens, apostrophes and periods.
 * Rejects markup, SQL text, digits and leading =, +, @ (spreadsheet formula injection) before storage and sync.
 */
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} '’.\-]*$/u;

export type NameResult =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly code: NameErrorCode; readonly message: string };

export function normalizeName(input: string): NameResult {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) return { ok: false, code: 'required', message: NAME_ERRORS.required };
  if (trimmed.length > NAME_MAX_LENGTH) return { ok: false, code: 'tooLong', message: NAME_ERRORS.tooLong };
  if (!NAME_PATTERN.test(trimmed)) return { ok: false, code: 'invalidChars', message: NAME_ERRORS.invalidChars };
  return { ok: true, name: trimmed };
}
