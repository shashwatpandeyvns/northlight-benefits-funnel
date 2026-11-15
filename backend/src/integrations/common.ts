/** Shared helpers for outbound integrations: timeouts, classification, scrubbing. No PII ever stored. */

export const REQUEST_TIMEOUT_MS = 10_000;

export type SendResult =
  | { kind: 'ok'; status: number; externalRef?: string | null }
  | { kind: 'retry'; status: number | null; error: string }
  | { kind: 'dead'; status: number | null; error: string }
  | { kind: 'rate_limited'; status: 429; error: string; monthly: boolean };

/** Removes emails and phone-like digit runs, truncates. Third-party error text only. */
export function scrub(text: string, max = 500): string {
  return text
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[digits]')
    .slice(0, max);
}

export type FetchLike = typeof fetch;

export type TimedResponse = { ok: true; res: Response } | { ok: false; timeout: boolean };

/** fetch with an abort timeout. Never throws. */
export async function timedFetch(
  f: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<TimedResponse> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new Error('timeout'));
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([f(url, { ...init, signal: ctrl.signal }), timeout]);
    return { ok: true, res };
  } catch (e) {
    return { ok: false, timeout: ctrl.signal.aborted || (e instanceof Error && e.name === 'AbortError') };
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a response body for classification only (Airtable's 429 kind). Callers must not store the text. */
export async function readBodyText(res: Response, max = 500): Promise<string> {
  try {
    return scrub(await res.text(), max);
  } catch {
    return '';
  }
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Generic classification used by the webhook and Meta senders. Only the HTTP status is kept: the receiver's body is
 * never read or stored (it may echo lead data), like the Airtable sender. outbox.last_error and execution_logs
 * therefore hold a short fixed string such as "HTTP 400".
 */
export async function classifyResponse(res: Response): Promise<SendResult> {
  if (res.status >= 200 && res.status < 300) return { kind: 'ok', status: res.status };
  const error = `HTTP ${res.status}`;
  if (isRetryableStatus(res.status)) return { kind: 'retry', status: res.status, error };
  return { kind: 'dead', status: res.status, error };
}

export function classifyTransportFailure(timeout: boolean): { kind: 'retry'; status: null; error: string } {
  return { kind: 'retry', status: null, error: timeout ? 'timeout' : 'network_error' };
}
