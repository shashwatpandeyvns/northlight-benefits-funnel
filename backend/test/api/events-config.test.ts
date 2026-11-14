/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers read untyped JSON and D1 rows */
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearAll, send, testEnv } from './fixtures';

beforeEach(clearAll);

const events = () => ({
  session_id: crypto.randomUUID(),
  funnel_id: 'ssd-qualification',
  funnel_version: '1.0.0',
  variant: 'default',
  events: [
    { name: 'step_view', step_key: 'receiving_ben', step_index: 1, at: '2026-11-14T10:00:00.000Z' },
    { name: 'step_view', step_key: 'visit', step_index: 5, at: '2026-11-14T10:00:05.000Z' },
  ],
});

describe('POST /api/events', () => {
  it('stores a batch and answers 202', async () => {
    const { res, json } = await send('/api/events', { body: events() });
    expect(res.status, JSON.stringify(json)).toBe(202);
    expect(json).toEqual({ ok: true });
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM funnel_events').first<any>()).n).toBe(2);
  });

  it('rejects bad bodies', async () => {
    expect((await send('/api/events', { body: { ...events(), extra: 1 } })).res.status).toBe(422);
    expect((await send('/api/events', { rawBody: '{' })).res.status).toBe(400);
    expect((await send('/api/events', { rawBody: '{}', headers: { 'content-type': 'text/plain' } })).res.status).toBe(415);
  });

  it('FUNNEL_EVENTS_ENABLED=false answers 202 and stores nothing', async () => {
    const { res } = await send('/api/events', { body: events(), env: testEnv({ FUNNEL_EVENTS_ENABLED: 'false' }) });
    expect(res.status).toBe(202);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM funnel_events').first<any>()).n).toBe(0);
  });
});

describe('GET /api/config', () => {
  it('is disabled by default and exposes no secrets', async () => {
    const { res, json } = await send('/api/config', { method: 'GET' });
    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, meta: { enabled: false, pixel_id: null }, turnstile_site_key: null });
  });

  it('reflects Meta and Turnstile public settings only', async () => {
    const e = testEnv({ META_ENABLED: 'true', META_PIXEL_ID: '123', META_CAPI_TOKEN: 'secret-token', TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET: 'secret-ts' });
    const { json, text } = await send('/api/config', { method: 'GET', env: e });
    expect(json).toEqual({ ok: true, meta: { enabled: true, pixel_id: '123' }, turnstile_site_key: 'site' });
    expect(text).not.toContain('secret');
    const off = await send('/api/config', { method: 'GET', env: testEnv({ META_ENABLED: 'true' }) });
    expect(off.json.meta).toEqual({ enabled: false, pixel_id: null });
  });
});
