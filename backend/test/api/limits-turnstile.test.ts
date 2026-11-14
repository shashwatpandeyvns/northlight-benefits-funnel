/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers read untyped JSON and D1 rows */
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEventsRateLimit } from '../../src/lib/ratelimit';
import { clearAll, countAll, miniApp, send, testEnv, totalRows, validBody } from './fixtures';

beforeEach(async () => {
  await clearAll();
  resetEventsRateLimit();
});

const batch = () => ({
  session_id: crypto.randomUUID(),
  funnel_id: 'ssd-qualification',
  funnel_version: '1.0.0',
  variant: 'default',
  events: [{ name: 'step_view', step_key: 'visit', step_index: 5, at: '2026-11-14T10:00:05.000Z' }],
});

describe('POST /api/events rate limit', () => {
  it('answers 429 with Retry-After after EVENTS_RATE_LIMIT_MAX per IP, per window', async () => {
    const e = testEnv({ EVENTS_RATE_LIMIT_MAX: '3', EVENTS_RATE_LIMIT_WINDOW_SEC: '60' });
    const h = { 'CF-Connecting-IP': '203.0.113.9' };
    for (let i = 0; i < 3; i++) expect((await send('/api/events', { body: batch(), env: e, headers: h })).res.status).toBe(202);
    const blocked = await send('/api/events', { body: batch(), env: e, headers: h });
    expect(blocked.res.status).toBe(429);
    expect(blocked.json.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.res.headers.get('Retry-After'))).toBeGreaterThan(0);
    // another IP is unaffected
    expect((await send('/api/events', { body: batch(), env: e, headers: { 'CF-Connecting-IP': '203.0.113.10' } })).res.status).toBe(202);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM funnel_events').first<any>()).n).toBe(4);
  });
});

describe('Turnstile policy', () => {
  const down = (async () => new Response('x', { status: 500 })) as never;
  const body = () => ({ ...validBody(), turnstile_token: 'tok' });

  it('a verifier outage fails OPEN by default', async () => {
    const r = await send('/api/leads', { body: body(), env: testEnv({ TURNSTILE_SECRET: 's' }), app: miniApp({ fetch: down }) });
    expect(r.res.status).toBe(200);
  });

  it('TURNSTILE_FAIL_CLOSED=true rejects on a verifier outage and stores nothing', async () => {
    const e = testEnv({ TURNSTILE_SECRET: 's', TURNSTILE_FAIL_CLOSED: 'true' });
    const r = await send('/api/leads', { body: body(), env: e, app: miniApp({ fetch: down }) });
    expect(r.res.status).toBe(403);
    expect(r.json.error.code).toBe('BOT_CHECK_FAILED');
    expect(totalRows(await countAll())).toBe(0);
  });

  it('a passing token still succeeds when fail-closed', async () => {
    const ok = vi.fn(async () => Response.json({ success: true }));
    const e = testEnv({ TURNSTILE_SECRET: 's', TURNSTILE_FAIL_CLOSED: 'true' });
    const r = await send('/api/leads', { body: body(), env: e, app: miniApp({ fetch: ok as never }) });
    expect(r.res.status).toBe(200);
  });
});
