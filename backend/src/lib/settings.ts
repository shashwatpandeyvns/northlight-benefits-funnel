import type { Env } from '../env';

/**
 * Optional tuning vars read by WP-B code that are NOT yet declared in backend/src/env.ts
 * (contract change request in the WP-B hand-off). All have safe defaults.
 */
type TunableEnv = Env & {
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SEC?: string;
  FUNNEL_EVENTS_ENABLED?: string;
};

export function isTrue(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === 'true';
}

export function intVar(value: string | undefined, fallback: number, min = 0): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Fastest plausible walk through the funnel. Faster submissions are treated as bots. */
export const MIN_FILL_MS = 1500;

export interface LeadSettings {
  retentionDays: number;
  maxAttempts: number;
  rateLimitMax: number;
  rateLimitWindowMs: number;
  airtableEnabled: boolean;
  metaEnabled: boolean;
  webhookEnabled: boolean;
  metaSendIp: boolean;
}

export function leadSettings(env: Env): LeadSettings {
  const e = env as TunableEnv;
  const airtableEnabled =
    isTrue(e.AIRTABLE_ENABLED) && Boolean(e.AIRTABLE_BASE_ID?.trim()) && Boolean(e.AIRTABLE_TOKEN?.trim());
  const metaEnabled = isTrue(e.META_ENABLED) && Boolean(e.META_PIXEL_ID?.trim()) && Boolean(e.META_CAPI_TOKEN?.trim());
  return {
    retentionDays: intVar(e.RETENTION_DAYS, 90, 1),
    maxAttempts: intVar(e.OUTBOX_MAX_ATTEMPTS, 10, 1),
    rateLimitMax: intVar(e.RATE_LIMIT_MAX, 10, 1),
    rateLimitWindowMs: intVar(e.RATE_LIMIT_WINDOW_SEC, 3600, 1) * 1000,
    airtableEnabled,
    metaEnabled,
    webhookEnabled: Boolean(e.LEAD_WEBHOOK_URL?.trim()),
    metaSendIp: isTrue(e.META_SEND_IP),
  };
}

export function funnelEventsEnabled(env: Env): boolean {
  return (env as TunableEnv).FUNNEL_EVENTS_ENABLED?.trim().toLowerCase() !== 'false';
}
