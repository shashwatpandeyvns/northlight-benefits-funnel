export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export type TurnstileOutcome =
  /** Not configured (no secret). */
  | 'disabled'
  | 'passed'
  /** Cloudflare explicitly rejected the token, or a token is required and missing. */
  | 'rejected'
  /** Verifier unreachable, timed out or answered nonsense. Fail open by default (D-015); TURNSTILE_FAIL_CLOSED=true rejects instead (routes/leads.ts). */
  | 'unverified';

/**
 * Verifies a Turnstile token. Only the secret and the token are sent. Never throws.
 * `fetchImpl` is injected in tests; production uses the global fetch.
 */
export async function verifyTurnstile(
  secret: string | undefined,
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 3000,
): Promise<TurnstileOutcome> {
  if (!secret?.trim()) return 'disabled';
  if (!token) return 'rejected';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }).toString(),
      signal: controller.signal,
    });
    if (!res.ok) return 'unverified';
    const data = (await res.json()) as { success?: unknown; 'error-codes'?: unknown };
    if (data.success === true) return 'passed';
    const codes = Array.isArray(data['error-codes']) ? (data['error-codes'] as unknown[]) : [];
    // Server-side verifier problems are not the visitor's fault: fail open.
    if (codes.includes('internal-error') || codes.includes('missing-input-secret') || codes.includes('invalid-input-secret')) {
      return 'unverified';
    }
    if (data.success === false) return 'rejected';
    return 'unverified';
  } catch {
    return 'unverified';
  } finally {
    clearTimeout(timer);
  }
}
