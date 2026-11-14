/**
 * Meta Conversions API sender. Ships DISABLED (META_ENABLED=false). Verified against a local mock only;
 * graph.facebook.com is never called by any test.
 * The payload is built from MetaSafeInput and the allowlist constants only.
 */
import { META_EVENT_KEYS, META_TOP_LEVEL_KEYS, META_USER_DATA_KEYS, type MetaSafeInput } from '@funnel/shared';
import type { Env } from '../env';
import { classifyResponse, classifyTransportFailure, timedFetch, type FetchLike, type SendResult } from './common';

/** Pinned Graph API version. TO VERIFY: current supported version (META_TRACKING_PLAN section 3). */
export const META_API_VERSION = 'v21.0';
export const DEFAULT_META_API_BASE = 'https://graph.facebook.com';

export interface MetaUserData {
  client_user_agent?: string;
  fbp?: string;
  fbc?: string;
  client_ip_address?: string;
}

export interface MetaLeadEvent {
  event_name: 'Lead';
  event_time: number;
  event_id: string;
  action_source: 'website';
  event_source_url: string;
  user_data: MetaUserData;
}

export interface MetaPayload {
  data: [MetaLeadEvent];
  test_event_code?: string;
}

function nonEmpty(v: string | null | undefined): v is string {
  return typeof v === 'string' && v.length > 0;
}

/** Builds the CAPI body from the allowlist only. */
export function buildMetaLeadEvent(input: MetaSafeInput, testEventCode?: string | null): MetaPayload {
  const user_data: MetaUserData = {};
  if (nonEmpty(input.userAgent)) user_data.client_user_agent = input.userAgent;
  if (nonEmpty(input.fbp)) user_data.fbp = input.fbp;
  if (nonEmpty(input.fbc)) user_data.fbc = input.fbc;
  if (nonEmpty(input.ip)) user_data.client_ip_address = input.ip;
  const event: MetaLeadEvent = {
    event_name: 'Lead',
    event_time: input.eventTimeSec,
    event_id: input.eventId,
    action_source: 'website',
    event_source_url: `${input.origin.replace(/\/+$/, '')}/`,
    user_data,
  };
  const payload: MetaPayload = { data: [event] };
  if (nonEmpty(testEventCode)) payload.test_event_code = testEventCode;
  return payload;
}

/** True when every key of a payload is on the allowlists. Used by tests and as a runtime guard. */
export function payloadKeysAllowed(p: unknown): boolean {
  if (typeof p !== 'object' || p === null) return false;
  const top = p as Record<string, unknown>;
  if (!Object.keys(top).every((k) => (META_TOP_LEVEL_KEYS as readonly string[]).includes(k))) return false;
  const data = top.data;
  if (!Array.isArray(data)) return false;
  return data.every((ev: unknown) => {
    if (typeof ev !== 'object' || ev === null) return false;
    const e = ev as Record<string, unknown>;
    if (!Object.keys(e).every((k) => (META_EVENT_KEYS as readonly string[]).includes(k))) return false;
    const ud = e.user_data;
    return (
      typeof ud === 'object' &&
      ud !== null &&
      Object.keys(ud).every((k) => (META_USER_DATA_KEYS as readonly string[]).includes(k))
    );
  });
}

export function isMetaConfigured(env: Env): boolean {
  return env.META_ENABLED === 'true' && !!env.META_PIXEL_ID && !!env.META_CAPI_TOKEN;
}

export function metaEndpoint(env: Env): string {
  const base = (env.META_API_BASE || DEFAULT_META_API_BASE).replace(/\/+$/, '');
  return `${base}/${META_API_VERSION}/${encodeURIComponent(env.META_PIXEL_ID ?? '')}/events`;
}

export async function sendMetaEvent(env: Env, payload: MetaPayload, f: FetchLike): Promise<SendResult> {
  if (!payloadKeysAllowed(payload)) return { kind: 'dead', status: null, error: 'payload_not_allowlisted' };
  const r = await timedFetch(f, metaEndpoint(env), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.META_CAPI_TOKEN ?? ''}` },
    body: JSON.stringify(payload),
  });
  if (!r.ok) return classifyTransportFailure(r.timeout);
  return classifyResponse(r.res);
}
