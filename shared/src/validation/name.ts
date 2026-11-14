/** First / last name: required after trimming (whitespace-only is rejected, as in the reference). */

export const NAME_ERRORS = {
  required: 'Required',
  tooLong: 'Must be 80 characters or fewer',
} as const;

export type NameErrorCode = keyof typeof NAME_ERRORS;

export const NAME_MAX_LENGTH = 80;

export type NameResult =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly code: NameErrorCode; readonly message: string };

export function normalizeName(input: string): NameResult {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) return { ok: false, code: 'required', message: NAME_ERRORS.required };
  if (trimmed.length > NAME_MAX_LENGTH) return { ok: false, code: 'tooLong', message: NAME_ERRORS.tooLong };
  return { ok: true, name: trimmed };
}
