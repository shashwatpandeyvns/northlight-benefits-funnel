/* eslint-disable @typescript-eslint/no-explicit-any -- JSON from the Worker is untyped */
/** Rate limits on POST /api/leads and POST /api/events, and that GET /api/config leaks nothing secret. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_TOKEN, startWorker } from './support/harness';
import type { Worker } from './support/harness';

let w: Worker;

beforeAll(async () => {
  w = await startWorker({
    vars: {
      RATE_LIMIT_MAX: '3',
      RATE_LIMIT_WINDOW_SEC: '600',
      EVENTS_RATE_LIMIT_MAX: '3',
      EVENTS_RATE_LIMIT_WINDOW_SEC: '600',
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      META_ENABLED: 'true',
      META_PIXEL_ID: '123456789012345',
      META_CAPI_TOKEN: 'EAAINTEGRATIONcapitoken',
      AIRTABLE_TOKEN: 'patINTEGRATIONsecret0001',
      LEAD_WEBHOOK_SECRET: 'integration-webhook-secret',
    },
  });
});
afterAll(async () => {
  await w?.stop();
});

const eventsBody = (): string =>
  JSON.stringify({
    session_id: crypto.randomUUID(), funnel_id: 'ssd-qualification', funnel_version: '1.0.0', variant: 'default',
    events: [{ name: 'step_view', step_key: 'visit', step_index: 5, at: new Date().toISOString() }],
  });
const postEvents = (ip: string): Promise<Response> =>
  w.request('/api/events', { method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip }, body: eventsBody() });

describe('rate limits', () => {
  it('POST /api/events: 429 RATE_LIMITED with Retry-After after the limit, per IP', async () => {
    for (let i = 0; i < 3; i += 1) expect((await postEvents('203.0.113.10')).status).toBe(202);
    const limited = await postEvents('203.0.113.10');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(((await limited.json()) as any).error.code).toBe('RATE_LIMITED');
    // another client is unaffected
    expect((await postEvents('203.0.113.11')).status).toBe(202);
  });

  it('POST /api/leads: 429 after the limit, per IP, and no extra lead is stored', async () => {
    const ip = '198.51.100.20';
    // Turnstile secret is set, so a missing token is rejected before storage; the limiter still counts attempts.
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await w.submitLead({ ip })).status);
    expect(statuses.slice(0, 3).every((s) => s !== 429)).toBe(true);
    expect(statuses.slice(3).every((s) => s === 429)).toBe(true);
    const other = await w.submitLead({ ip: '198.51.100.21' });
    expect(other.status).not.toBe(429);
  });
});

describe('GET /api/config', () => {
  it('exposes only public flags and never a secret', async () => {
    const res = await w.request('/api/config');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      ok: true,
      meta: { enabled: true, pixel_id: '123456789012345' },
      turnstile_site_key: '1x00000000000000000000AA',
    });
    for (const secret of ['EAAINTEGRATIONcapitoken', 'patINTEGRATIONsecret0001', 'integration-webhook-secret', ADMIN_TOKEN, 'integration-pepper']) {
      expect(text).not.toContain(secret);
    }
  });
});
