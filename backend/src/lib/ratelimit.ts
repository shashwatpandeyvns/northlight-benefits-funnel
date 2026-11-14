import type { Context } from 'hono';
import type { AppEnv } from '../app';
import { errorResponse } from './http';
import { intVar } from './settings';

/**
 * Best-effort fixed-window per-IP limiter held in Worker isolate memory. It is NOT shared across isolates or
 * locations, so it bounds abuse of a cheap endpoint (POST /api/events) without a D1 write per request.
 * Skipped when there is no CF-Connecting-IP header (local tooling). Leads use the stricter D1-backed limit.
 */
const hits = new Map<string, { windowStart: number; count: number }>();
const MAX_TRACKED = 5_000;

export function checkEventsRateLimit(c: Context<AppEnv>, now: number): Response | null {
  const ip = c.req.header('CF-Connecting-IP')?.trim();
  if (!ip) return null;
  const max = intVar(c.env.EVENTS_RATE_LIMIT_MAX, 120, 1);
  const windowMs = intVar(c.env.EVENTS_RATE_LIMIT_WINDOW_SEC, 60, 1) * 1000;
  let entry = hits.get(ip);
  if (!entry || now - entry.windowStart >= windowMs) {
    if (hits.size >= MAX_TRACKED) {
      for (const [k, v] of hits) if (now - v.windowStart >= windowMs) hits.delete(k);
      if (hits.size >= MAX_TRACKED) hits.clear();
    }
    entry = { windowStart: now, count: 0 };
    hits.set(ip, entry);
  }
  entry.count++;
  if (entry.count > max) {
    return errorResponse(c, 'RATE_LIMITED', 'Too many requests, try again later', undefined, {
      'Retry-After': String(Math.max(1, Math.ceil((entry.windowStart + windowMs - now) / 1000))),
    });
  }
  return null;
}

/** Test helper. */
export function resetEventsRateLimit(): void {
  hits.clear();
}
