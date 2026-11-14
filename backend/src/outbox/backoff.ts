/** Retry backoff per ARCHITECTURE section 4. Pure: randomness is injected. */

export interface BackoffConfig {
  baseMs: number;
  capMs: number;
  /** Fraction, 0.2 means +/-20%. */
  jitter: number;
}

export const DEFAULT_BACKOFF: BackoffConfig = { baseMs: 30_000, capMs: 6 * 60 * 60 * 1000, jitter: 0.2 };

/**
 * delay = min(base * 2^(attempt-1), cap), then +/- jitter. `attempt` is the attempt that just failed (1-based).
 * `random` returns a value in [0, 1).
 */
export function computeBackoffMs(
  attempt: number,
  random: () => number = Math.random,
  cfg: BackoffConfig = DEFAULT_BACKOFF,
): number {
  const n = Math.max(1, Math.floor(attempt));
  const exp = Math.min(n - 1, 40);
  const raw = Math.min(cfg.baseMs * 2 ** exp, cfg.capMs);
  const factor = 1 + cfg.jitter * (2 * random() - 1);
  return Math.max(0, Math.round(raw * factor));
}

/** First millisecond of the next UTC calendar month. */
export function nextUtcMonthStart(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
}
