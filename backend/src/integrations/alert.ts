/**
 * Optional failure alert to a Slack-compatible incoming webhook. OFF unless the secret SLACK_WEBHOOK_URL is set.
 * The message carries counts, destination names and short error codes only: never a lead id, contact value,
 * answer, token or third-party error text. A failed alert is swallowed (it must never affect delivery).
 */
import type { Env } from '../env';
import { timedFetch, type FetchLike } from './common';

const ALERT_TIMEOUT_MS = 3_000;

/** https only, or plain http to localhost for a local mock receiver (same rule as the lead webhook). */
export function alertConfigured(env: Env): boolean {
  const raw = env.SLACK_WEBHOOK_URL?.trim();
  if (!raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

/** Only short code-like tokens survive: guards against free text slipping into a message. */
function code(value: string): string {
  return /^[A-Za-z0-9_.:-]{1,40}$/.test(value) ? value : 'unknown';
}

export function deadAlertText(destination: string, count: number, errorCode: string): string {
  return `[funnel] ${count} outbox row${count === 1 ? '' : 's'} dead for ${code(destination)} (error: ${code(errorCode)}). Review with GET /api/admin/outbox?status=dead, then replay.`;
}

export function pausedAlertText(destination: string, reason: string): string {
  return `[funnel] ${code(destination)} paused (reason: ${code(reason)}). Check GET /api/admin/destinations.`;
}

/** Never throws. Returns true when the receiver answered 2xx. */
export async function sendSlackAlert(env: Env, text: string, f: FetchLike): Promise<boolean> {
  if (!alertConfigured(env)) return false;
  try {
    const r = await timedFetch(
      f,
      env.SLACK_WEBHOOK_URL!.trim(),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) },
      ALERT_TIMEOUT_MS,
    );
    return r.ok && r.res.status >= 200 && r.res.status < 300;
  } catch {
    return false;
  }
}
