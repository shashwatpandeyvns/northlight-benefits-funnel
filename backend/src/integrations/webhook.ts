/** Signed lead webhook (API_SPEC section 5). The body never contains answers. */
import type { LeadDetail } from '../db/types';
import type { Env } from '../env';
import { classifyResponse, classifyTransportFailure, timedFetch, type FetchLike, type SendResult } from './common';

export function webhookConfigured(env: Env): boolean {
  if (!env.LEAD_WEBHOOK_URL || !env.LEAD_WEBHOOK_SECRET) return false;
  try {
    const u = new URL(env.LEAD_WEBHOOK_URL);
    if (u.protocol === 'https:') return true;
    // Plain http only for a local mock receiver.
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

const iso = (ms: number | null | undefined): string | null => (typeof ms === 'number' ? new Date(ms).toISOString() : null);

/** Takes only lead, consents and attribution from the detail; `detail.answers` is never read. */
export function buildWebhookBody(eventId: string, detail: Pick<LeadDetail, 'lead' | 'consents' | 'attribution'>) {
  const { lead, consents, attribution } = detail;
  return {
    event_id: eventId,
    event_type: 'lead.created',
    created_at: iso(lead.created_at),
    lead: {
      id: lead.id,
      funnel_id: lead.funnel_id,
      funnel_version: lead.funnel_version,
      variant: lead.variant,
      attorney_represented: lead.attorney_represented === 1,
      contact: {
        first_name: lead.first_name,
        last_name: lead.last_name,
        email: lead.email,
        phone_e164: lead.phone_e164,
      },
      consents: consents.map((c) => ({
        type: c.consent_type,
        granted: c.granted === 1,
        text_version: c.text_version,
        granted_at: iso(c.granted_at),
      })),
      attribution: {
        utm_source: attribution?.utm_source ?? null,
        utm_medium: attribution?.utm_medium ?? null,
        utm_campaign: attribution?.utm_campaign ?? null,
      },
    },
  };
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sendWebhook(
  env: Env,
  args: { eventId: string; attempt: number; nowMs: number; body: unknown },
  f: FetchLike,
): Promise<SendResult> {
  const raw = JSON.stringify(args.body);
  const ts = String(Math.floor(args.nowMs / 1000));
  const signature = await hmacSha256Hex(env.LEAD_WEBHOOK_SECRET ?? '', `${ts}.${raw}`);
  const r = await timedFetch(f, env.LEAD_WEBHOOK_URL ?? '', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Event-Id': args.eventId,
      'X-Event-Type': 'lead.created',
      'X-Attempt': String(args.attempt),
      'X-Timestamp': ts,
      'X-Signature': `v1=${signature}`,
    },
    body: raw,
  });
  if (!r.ok) return classifyTransportFailure(r.timeout);
  return classifyResponse(r.res);
}
