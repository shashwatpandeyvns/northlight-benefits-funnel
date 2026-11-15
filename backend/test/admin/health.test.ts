import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import type { Env } from '../../src/env';
import { createAdminRoutes } from '../../src/routes/admin';
import { T0, createFakeRepos, emptyStore, seedLead, seedOutbox } from './fakes';

const TOKEN = 'test-admin-token-0123456789';
const AUTH = { Authorization: `Bearer ${TOKEN}` };

function setup(env: Partial<Env> = {}) {
  const store = emptyStore();
  const repos = createFakeRepos(store);
  const app = new Hono<AppEnv>().route('/api/admin', createAdminRoutes({ repos, now: () => T0 }));
  const call = (path: string, init: RequestInit = {}, headers: Record<string, string> = AUTH) =>
    app.request(`/api/admin${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } }, { ADMIN_TOKEN: TOKEN, ...env } as Env);
  const post = (path: string, body?: unknown) =>
    call(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  return { store, call, post };
}

describe('GET /api/admin/health', () => {
  it('requires the admin token', async () => {
    const { call } = setup();
    expect((await call('/health', {}, {})).status).toBe(401);
  });

  it('summarises outbox, pauses, Airtable budget, last cron run and alert config without PII', async () => {
    const { call, store } = setup({ SLACK_WEBHOOK_URL: 'https://hooks.slack.example/x', AIRTABLE_MONTHLY_CALL_BUDGET: '500' });
    const lead = seedLead(store, 1);
    seedOutbox(store, lead.id, 'webhook', 'dead');
    seedOutbox(store, lead.id, 'airtable_sync', 'pending');
    store.state.set('airtable_sync', {
      destination: 'airtable_sync', period: '2026-11', calls_used: 42, records_synced: 100,
      consecutive_429: 0, paused_until: null, pause_reason: 'record_cap', last_call_at: null, updated_at: T0,
    });
    store.logs.push({ id: 1, kind: 'cron_run', trigger_source: 'inline', outcome: 'success', created_at: T0 - 1000 });
    store.logs.push({ id: 2, kind: 'cron_run', trigger_source: 'cron', outcome: 'success', created_at: T0 - 5000 });
    store.logs.push({ id: 3, kind: 'retention', trigger_source: 'cron', outcome: 'success', created_at: T0 - 9000 });
    const res = await call('/health');
    expect(res.status).toBe(200);
    const text = await res.text();
    const j = JSON.parse(text);
    expect(j.outbox).toMatchObject({ dead: 1, pending: 1 });
    expect(j.destinations.find((d: { destination: string }) => d.destination === 'airtable_sync')).toMatchObject({ paused: true, pause_reason: 'record_cap' });
    expect(j.destinations.find((d: { destination: string }) => d.destination === 'webhook')).toMatchObject({ paused: false });
    expect(j.airtable).toMatchObject({ calls_used: 42, call_budget: 500, records_synced: 100, record_cap: 950 });
    // inline runs do not count as the last cron run
    expect(j.last_cron_run).toMatchObject({ at: new Date(T0 - 5000).toISOString(), outcome: 'success' });
    expect(j.last_retention_run.at).toBe(new Date(T0 - 9000).toISOString());
    expect(j.alerts_configured).toBe(true);
    expect(text).not.toContain('hooks.slack');
    expect(text).not.toContain('@');
  });

  it('a rate_limit pause that has elapsed is not reported as paused; an active one is', async () => {
    const { call, store } = setup();
    const state = (paused_until: number) => ({
      destination: 'airtable_sync' as const, period: '2026-11', calls_used: 1, records_synced: 0,
      consecutive_429: 1, paused_until, pause_reason: 'rate_limit' as const, last_call_at: null, updated_at: T0,
    });
    store.state.set('airtable_sync', state(T0 - 1));
    const at = (j: { destinations: Array<{ destination: string }> }) => j.destinations.find((d) => d.destination === 'airtable_sync');
    expect(at(await (await call('/health')).json())).toEqual({ destination: 'airtable_sync', paused: false, paused_until: null, pause_reason: null });
    store.state.set('airtable_sync', state(T0 + 30_000));
    expect(at(await (await call('/health')).json())).toMatchObject({ paused: true, pause_reason: 'rate_limit', paused_until: new Date(T0 + 30_000).toISOString() });
  });

  it('reports no cron run yet and alerts off on an empty system', async () => {
    const { call } = setup();
    const j = (await (await call('/health')).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(j.last_cron_run).toBeNull();
    expect(j.alerts_configured).toBe(false);
    expect(j.outbox).toMatchObject({ dead: 0, pending: 0, oldest_pending_age_ms: null });
  });
});

describe('POST /destinations/:d/resume with records_synced', () => {
  it('resets the record counter so a record-cap pause does not come straight back', async () => {
    const { post, store } = setup();
    store.state.set('airtable_sync', {
      destination: 'airtable_sync', period: '2026-11', calls_used: 3, records_synced: 950,
      consecutive_429: 0, paused_until: null, pause_reason: 'record_cap', last_call_at: null, updated_at: T0,
    });
    const r = (await (await post('/destinations/airtable_sync/resume', { records_synced: 400 })).json()) as { destination: { records_synced: number; pause_reason: null } };
    expect(r.destination).toMatchObject({ records_synced: 400, pause_reason: null });
  });

  it('keeps the counter when no value is given and rejects bad values', async () => {
    const { post, store } = setup();
    store.state.set('airtable_sync', {
      destination: 'airtable_sync', period: '2026-11', calls_used: 3, records_synced: 950,
      consecutive_429: 0, paused_until: null, pause_reason: 'record_cap', last_call_at: null, updated_at: T0,
    });
    expect((await post('/destinations/airtable_sync/resume', { records_synced: -1 })).status).toBe(422);
    expect((await post('/destinations/airtable_sync/resume', { records_synced: 'x' })).status).toBe(422);
    const r = (await (await post('/destinations/airtable_sync/resume')).json()) as { destination: { records_synced: number } };
    expect(r.destination.records_synced).toBe(950);
  });
});
