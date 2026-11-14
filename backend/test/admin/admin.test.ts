import { QUESTIONS } from '@funnel/shared';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../../src/app';
import type { Env } from '../../src/env';
import { runRetention } from '../../src/jobs/retention';
import { neutralizeCell } from '../../src/routes/admin/csv';
import { createAdminRoutes } from '../../src/routes/admin';
import type { AdminDeps } from '../../src/routes/admin';
import { T0, createFakeRepos, emptyStore, seedLead, seedOutbox } from './fakes';
import type { Store } from './fakes';

const TOKEN = 'test-admin-token-0123456789';
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const AT_ENV = {
  ADMIN_TOKEN: TOKEN,
  AIRTABLE_ENABLED: 'true',
  AIRTABLE_BASE_ID: 'appTEST0001',
  AIRTABLE_TABLE: 'Leads',
  AIRTABLE_TOKEN: 'pat-test',
  AIRTABLE_API_BASE: 'http://airtable.local',
};

function setup(env: Partial<Env> = {}, extra: Partial<AdminDeps> = {}) {
  const store = emptyStore();
  const repos = createFakeRepos(store);
  const app = new Hono<AppEnv>().route('/api/admin', createAdminRoutes({ repos, now: () => T0, ...extra }));
  const call = (path: string, init: RequestInit = {}, headers: Record<string, string> = AUTH) =>
    app.request(`/api/admin${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } }, { ADMIN_TOKEN: TOKEN, ...env } as Env);
  const post = (path: string, body?: unknown) =>
    call(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  return { store, call, post };
}

/** Minimal RFC 4180 parser for the tests. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r') { /* skip */ }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  return rows;
}

describe('admin auth', () => {
  it('rejects missing, wrong and malformed tokens with 401 and no-store', async () => {
    const { call } = setup();
    const cases: Array<Record<string, string>> = [{}, { Authorization: 'Bearer nope' }, { Authorization: TOKEN }, { Authorization: 'Basic abc' }];
    for (const headers of cases) {
      const res = await call('/stats', {}, headers);
      expect(res.status).toBe(401);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('rejects everything when ADMIN_TOKEN is not configured', async () => {
    const { call } = setup({ ADMIN_TOKEN: undefined });
    expect((await call('/stats', {}, { Authorization: 'Bearer undefined' })).status).toBe(401);
    expect((await call('/stats', {}, { Authorization: 'Bearer ' })).status).toBe(401);
  });

  it('accepts the right token, sets no-store, and logs the call without PII or ids', async () => {
    const { call, store } = setup();
    seedLead(store, 1);
    const res = await call('/leads/lead-1');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const log = store.logs.find((l) => l.kind === 'admin');
    expect(log).toMatchObject({ action: 'GET /leads/:id', outcome: 'success', http_status: 200 });
    const dump = JSON.stringify(store.logs);
    expect(dump).not.toContain('lead-1');
    expect(dump).not.toContain('example.com');
    expect(dump).not.toContain(TOKEN);
  });

  it('logs unauthorized calls as errors', async () => {
    const { call, store } = setup();
    await call('/stats', {}, {});
    expect(store.logs[0]).toMatchObject({ kind: 'admin', outcome: 'error', http_status: 401, error_code: 'UNAUTHORIZED' });
  });
});

describe('leads list and detail', () => {
  it('lists with contact fields, without answers, hashes or keys; paginates and filters', async () => {
    const { call, store } = setup();
    for (let i = 1; i <= 3; i++) seedLead(store, i, { attorney_represented: i === 2 ? 1 : 0 });
    const res = await call('/leads?limit=2');
    const body = (await res.json()) as { items: Array<Record<string, unknown>>; next_cursor: string | null };
    expect(body.items).toHaveLength(2);
    expect(body.next_cursor).not.toBeNull();
    expect(body.items[0]).toHaveProperty('email');
    for (const item of body.items) {
      expect(item).not.toHaveProperty('answers');
      expect(item).not.toHaveProperty('ip_hash');
      expect(item).not.toHaveProperty('idempotency_key');
      expect(item).not.toHaveProperty('request_hash');
    }
    const flagged = (await (await call('/leads?attorney_represented=1')).json()) as { items: Array<{ id: string }> };
    expect(flagged.items.map((i) => i.id)).toEqual(['lead-2']);
    expect((await call('/leads?limit=999')).status).toBe(422);
    expect((await call('/leads?from=garbage')).status).toBe(422);
  });

  it('detail includes answers, consents, attribution and outbox; unknown id is 404', async () => {
    const { call, store } = setup();
    seedLead(store, 1);
    seedOutbox(store, 'lead-1', 'meta_capi', 'pending');
    const body = (await (await call('/leads/lead-1')).json()) as Record<string, unknown[] | Record<string, unknown>>;
    expect(body.answers).toHaveLength(2);
    expect(body.consents).toHaveLength(1);
    expect(body.outbox).toHaveLength(1);
    expect(body.attribution).toMatchObject({ utm_source: 'facebook' });
    expect((await call('/leads/nope')).status).toBe(404);
  });
});

describe('export', () => {
  it('csv equals the seeded data and omits answers unless requested', async () => {
    const { call, store } = setup();
    for (let i = 1; i <= 3; i++) seedLead(store, i);
    const res = await call('/leads/export');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/csv');
    const rows = parseCsv(await res.text());
    const [header, ...data] = rows as [string[], ...string[][]];
    expect(header).toEqual(['lead_id', 'created_at', 'funnel_id', 'funnel_version', 'variant', 'attorney_represented', 'first_name', 'last_name', 'email', 'phone_e164', 'duplicate_count']);
    expect(header.some((h) => h.startsWith('PPR_') || h === 'start_age_gate')).toBe(false);
    expect(data).toHaveLength(3);
    // oldest first (lead-3 is the oldest)
    expect(data.map((r) => r[0])).toEqual(['lead-3', 'lead-2', 'lead-1']);
    const lead1 = data.find((r) => r[0] === 'lead-1') as string[];
    expect(lead1[8]).toBe('ada1@example.com');
    expect(lead1[6]).toBe('Ada1');
    expect(lead1[1]).toBe(new Date(T0 - 3_600_000).toISOString());
    // phone starts with '+', so it is neutralized by design
    expect(lead1[9]).toBe("'+15550101" + '00');
  });

  it('json export has the same records and no answer keys by default', async () => {
    const { call, store } = setup();
    seedLead(store, 1);
    const body = (await (await call('/leads/export?format=json')).json()) as { count: number; items: Array<Record<string, unknown>> };
    expect(body.count).toBe(1);
    expect(body.items[0]).toMatchObject({ lead_id: 'lead-1', email: 'ada1@example.com', attorney_represented: 0 });
    expect(Object.keys(body.items[0] ?? {}).some((k) => k.startsWith('PPR_'))).toBe(false);
  });

  it('include_answers=1 adds one column per reference field plus start_age_gate, with labels', async () => {
    const { call, store } = setup();
    seedLead(store, 1, { attorney_represented: 1 });
    const rows = parseCsv(await (await call('/leads/export?include_answers=1&include_consents=1')).text());
    const [header, data] = rows as [string[], string[]];
    for (const q of QUESTIONS) expect(header).toContain(q.dataKey);
    expect(header).toContain('start_age_gate');
    expect(header).toContain('attorney_represented');
    const get = (col: string) => data[header.indexOf(col)];
    const rb = QUESTIONS.find((q) => q.id === 'receiving_ben');
    const label = rb?.options.find((o) => o.value === 'none')?.label;
    expect(label).toBeTruthy();
    expect(get(rb?.dataKey ?? '')).toBe(label);
    expect(get('start_age_gate')).toBe('yes');
    expect(get('attorney_represented')).toBe('1');
    expect(get('consent_type')).toBe('contact_tcpa');
    expect(get('consent_text_version')).toBe('2026-11-14');
  });

  it('neutralizes formula cells in csv but leaves json untouched', async () => {
    const { call, store } = setup();
    seedLead(store, 1, { first_name: '=HYPERLINK("http://example.com","x")', last_name: '@SUM(1)', email: '-1+1@example.com' });
    seedLead(store, 2, { first_name: '\tTabbed', last_name: '\rCarriage', email: '+x@example.com' });
    const rows = parseCsv(await (await call('/leads/export')).text()).slice(1);
    const byId = new Map(rows.map((r) => [r[0], r]));
    expect(byId.get('lead-1')?.[6]).toBe('\'=HYPERLINK("http://example.com","x")');
    expect(byId.get('lead-1')?.[7]).toBe("'@SUM(1)");
    expect(byId.get('lead-1')?.[8]).toBe("'-1+1@example.com");
    expect(byId.get('lead-2')?.[6]).toBe("'\tTabbed");
    expect(byId.get('lead-2')?.[8]).toBe("'+x@example.com");
    const json = (await (await call('/leads/export?format=json')).json()) as { items: Array<Record<string, string>> };
    expect(json.items.find((i) => i.lead_id === 'lead-1')?.last_name).toBe('@SUM(1)');
    expect(neutralizeCell('plain')).toBe('plain');
    expect(neutralizeCell(null)).toBe('');
  });

  it('filters by date range and reads D1 only (no fetch) while Airtable is paused', async () => {
    const fetchSpy = vi.fn();
    const { call, store, post } = setup({}, { fetch: fetchSpy as unknown as typeof fetch });
    seedLead(store, 1);
    seedLead(store, 5);
    await post('/destinations/airtable_sync/pause', { until: null });
    const from = new Date(T0 - 2 * 3_600_000).toISOString();
    const body = (await (await call(`/leads/export?format=json&from=${encodeURIComponent(from)}`)).json()) as { items: Array<{ lead_id: string }> };
    expect(body.items.map((i) => i.lead_id)).toEqual(['lead-1']);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await call('/leads/export?format=xml')).status).toBe(422);
    expect((await call('/leads/export?include_answers=yes')).status).toBe(422);
  });

  it('export of more than one page returns every lead', async () => {
    const { call, store } = setup();
    for (let i = 1; i <= 205; i++) seedLead(store, i);
    const body = (await (await call('/leads/export?format=json')).json()) as { count: number };
    expect(body.count).toBe(205);
  });
});

describe('outbox replay', () => {
  it('replays dead, cancelled and pending; 409 for processing and delivered without force', async () => {
    const { post, store } = setup();
    seedLead(store, 1);
    const dead = seedOutbox(store, 'lead-1', 'meta_capi', 'dead');
    const proc = seedOutbox(store, 'lead-1', 'webhook', 'processing');
    const del = seedOutbox(store, 'lead-1', 'airtable_sync', 'delivered');
    expect((await post(`/outbox/${proc.id}/replay`, {})).status).toBe(409);
    expect((await post(`/outbox/${del.id}/replay`, { force: false })).status).toBe(409);
    expect((await post(`/outbox/${dead.id}/replay`, {})).status).toBe(200);
    expect(dead).toMatchObject({ status: 'pending', attempts: 0, next_attempt_at: T0 });
    expect((await post(`/outbox/${del.id}/replay`, { force: true })).status).toBe(200);
    expect(del.status).toBe('pending');
    expect((await post('/outbox/missing/replay', {})).status).toBe(404);
    expect((await post(`/outbox/${dead.id}/replay`, { force: 'yes' })).status).toBe(422);
    const bad = await post(`/outbox/${dead.id}/replay`, undefined);
    expect(bad.status).toBe(200);
  });

  it('409 body uses the INVALID_STATE envelope', async () => {
    const { post, store } = setup();
    seedLead(store, 1);
    const proc = seedOutbox(store, 'lead-1', 'webhook', 'processing');
    const body = (await (await post(`/outbox/${proc.id}/replay`, {})).json()) as { ok: boolean; error: { code: string } };
    expect(body).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
  });

  it('bulk replay moves matching dead rows only and validates the body', async () => {
    const { post, store, call } = setup();
    seedLead(store, 1);
    seedOutbox(store, 'lead-1', 'meta_capi', 'dead');
    seedOutbox(store, 'lead-1', 'webhook', 'dead');
    seedOutbox(store, 'lead-1', 'airtable_sync', 'delivered');
    const res = await post('/outbox/replay', { status: 'dead', destination: 'meta_capi' });
    expect(await res.json()).toMatchObject({ ok: true, replayed: 1 });
    expect(store.outbox.map((o) => o.status).sort()).toEqual(['dead', 'delivered', 'pending']);
    expect((await post('/outbox/replay', { status: 'delivered' })).status).toBe(422);
    expect((await post('/outbox/replay', { destination: 'nope' })).status).toBe(422);
    const list = (await (await call('/outbox?status=dead')).json()) as { items: unknown[] };
    expect(list.items).toHaveLength(1);
    expect((await call('/outbox?status=bogus')).status).toBe(422);
  });

  it('manual process calls the processor with trigger manual and returns the counts', async () => {
    const processOutbox = vi.fn(async () => ({ run_id: 'r', claimed: 3, delivered: 2, retried: 1, dead: 0, cancelled: 0, deferred: 0 }));
    const { post } = setup({}, { processOutbox });
    const res = await post('/outbox/process', { limit: 5 });
    expect(await res.json()).toMatchObject({ ok: true, claimed: 3, delivered: 2, retried: 1, dead: 0 });
    expect(processOutbox).toHaveBeenCalledWith(expect.anything(), { trigger: 'manual', limit: 5 }, expect.objectContaining({ now: expect.any(Function) }));
    expect((await post('/outbox/process', { limit: 0 })).status).toBe(422);
  });
});

describe('erasure', () => {
  function seedDelivered(store: Store, n: number) {
    seedLead(store, n);
    seedOutbox(store, `lead-${n}`, 'meta_capi', 'cancelled');
    seedOutbox(store, `lead-${n}`, 'airtable_sync', 'delivered', { external_ref: 'recTEST0001' });
  }
  const rowCount = (s: Store) => s.leads.length + s.answers.length + s.consents.length + s.attribution.length + s.outbox.length;

  it('deletes the Airtable record first (one call, counted), then every row; second delete is 404', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    const { call, store } = setup(AT_ENV, { fetch: fetchMock as unknown as typeof fetch });
    seedDelivered(store, 1);
    const res = await call('/leads/lead-1', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deleted: true });
    expect(rowCount(store)).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://airtable.local/v0/appTEST0001/Leads/recTEST0001');
    expect(init.method).toBe('DELETE');
    expect(store.state.get('airtable_sync')?.calls_used).toBe(1);
    expect((await call('/leads/lead-1', { method: 'DELETE' })).status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([500, 429, 404, 401])('Airtable HTTP %i gives 502 UPSTREAM_FAILED and deletes nothing', async (status) => {
    const fetchMock = vi.fn(async () => new Response('{}', { status }));
    const { call, store } = setup(AT_ENV, { fetch: fetchMock as unknown as typeof fetch });
    seedDelivered(store, 1);
    const before = rowCount(store);
    const res = await call('/leads/lead-1', { method: 'DELETE' });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: 'UPSTREAM_FAILED' } });
    expect(rowCount(store)).toBe(before);
    expect(store.state.get('airtable_sync')?.calls_used).toBe(1);
  });

  it('network error gives 502 and deletes nothing', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('network down'); });
    const { call, store } = setup(AT_ENV, { fetch: fetchMock as unknown as typeof fetch });
    seedDelivered(store, 1);
    expect((await call('/leads/lead-1', { method: 'DELETE' })).status).toBe(502);
    expect(store.leads).toHaveLength(1);
  });

  it('refuses (502) when a delivered Airtable row exists but Airtable is not configured', async () => {
    const fetchMock = vi.fn();
    const { call, store } = setup({}, { fetch: fetchMock as unknown as typeof fetch });
    seedDelivered(store, 1);
    expect((await call('/leads/lead-1', { method: 'DELETE' })).status).toBe(502);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.leads).toHaveLength(1);
  });

  it('a lead with no delivered Airtable row is deleted without any Airtable call', async () => {
    const fetchMock = vi.fn();
    const { call, store } = setup(AT_ENV, { fetch: fetchMock as unknown as typeof fetch });
    seedLead(store, 1);
    seedOutbox(store, 'lead-1', 'airtable_sync', 'pending');
    expect((await call('/leads/lead-1', { method: 'DELETE' })).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rowCount(store)).toBe(0);
  });
});

describe('destinations and stats', () => {
  it('shows state, pauses manually and resumes without resetting the call counter', async () => {
    const { call, post, store } = setup();
    store.state.set('airtable_sync', { destination: 'airtable_sync', period: '2026-11', calls_used: 42, records_synced: 100, consecutive_429: 0, paused_until: null, pause_reason: null, last_call_at: null, updated_at: T0 });
    const list = (await (await call('/destinations')).json()) as { items: Array<{ destination: string; calls_used: number }> };
    expect(list.items.map((i) => i.destination)).toEqual(['airtable_sync', 'meta_capi', 'webhook']);
    expect(list.items[0]?.calls_used).toBe(42);
    const until = new Date(T0 + 3_600_000).toISOString();
    const paused = (await (await post('/destinations/airtable_sync/pause', { until })).json()) as { destination: { paused_until: string; pause_reason: string } };
    expect(paused.destination).toMatchObject({ paused_until: until, pause_reason: 'manual' });
    const resumed = (await (await post('/destinations/airtable_sync/resume')).json()) as { destination: { paused_until: null; calls_used: number } };
    expect(resumed.destination).toMatchObject({ paused_until: null, calls_used: 42 });
    expect((await post('/destinations/nope/pause', {})).status).toBe(404);
    expect((await post('/destinations/airtable_sync/pause', { until: 'garbage' })).status).toBe(422);
  });

  it('stats reports leads per day, outbox counts, oldest pending age, dead count, airtable usage and step counts', async () => {
    const { call, store } = setup();
    seedLead(store, 1);
    seedLead(store, 2, { attorney_represented: 1 });
    seedLead(store, 30); // previous day
    seedOutbox(store, 'lead-1', 'meta_capi', 'dead');
    seedOutbox(store, 'lead-2', 'meta_capi', 'pending', { created_at: T0 - 5000 });
    store.state.set('airtable_sync', { destination: 'airtable_sync', period: '2026-11', calls_used: 7, records_synced: 21, consecutive_429: 0, paused_until: T0 + 1000, pause_reason: 'rate_limit', last_call_at: null, updated_at: T0 });
    store.events.push({ session_id: 's', funnel_id: 'f', funnel_version: '1', variant: 'default', name: 'step_view', step_key: 'receiving_ben', step_index: 1, occurred_at: T0, created_at: T0 });
    const body = (await (await call('/stats')).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(body.leads.total).toBe(3);
    expect(body.leads.flagged_attorney).toBe(1);
    expect(body.leads.per_day.reduce((a: number, d: { n: number }) => a + d.n, 0)).toBe(3);
    expect(body.outbox.dead_count).toBe(1);
    expect(body.outbox.oldest_pending_age_ms).toBe(5000);
    expect(body.outbox.by_destination_status.meta_capi).toEqual({ dead: 1, pending: 1 });
    expect(body.airtable).toMatchObject({ calls_used: 7, records_synced: 21, pause_reason: 'rate_limit' });
    expect(body.funnel_steps).toEqual([{ variant: 'default', name: 'step_view', step_key: 'receiving_ben', n: 1 }]);
    expect((await call('/stats?days=0')).status).toBe(422);
  });
});

describe('retention', () => {
  it('dry run counts but changes nothing', async () => {
    const { post, store } = setup();
    store.purgeable = 7;
    store.prunable = { logs: 11, events: 13 };
    const body = await (await post('/retention/run', { dry_run: true })).json();
    expect(body).toMatchObject({ ok: true, dry_run: true, leads: 7, logs: 11, events: 13 });
    expect(store.purgeable).toBe(7);
    expect(store.prunable).toEqual({ logs: 11, events: 13 });
    expect(store.calls).toEqual(['purgeExpired:true', 'prune:true']);
  });

  it('a missing dry_run flag is a dry run; dry_run=false applies', async () => {
    const { post, store } = setup();
    store.purgeable = 7;
    store.prunable = { logs: 2, events: 3 };
    expect(await (await post('/retention/run', {})).json()).toMatchObject({ dry_run: true });
    expect(store.purgeable).toBe(7);
    expect(await (await post('/retention/run', { dry_run: false })).json()).toMatchObject({ dry_run: false, leads: 7, logs: 2, events: 3 });
    expect(store.purgeable).toBe(0);
    expect(store.prunable).toEqual({ logs: 0, events: 0 });
    expect((await post('/retention/run', { dry_run: 'no' })).status).toBe(422);
  });

  it('runRetention writes one retention log row with counts only and prunes with LOG_RETENTION_DAYS', async () => {
    const store = emptyStore();
    const repos = createFakeRepos(store);
    const spy = vi.spyOn(repos.leadReads, 'pruneLogsAndEvents');
    store.purgeable = 3;
    const r = await runRetention({ LOG_RETENTION_DAYS: '10' } as Env, { dryRun: false, trigger: 'cron' }, { repos, now: () => T0 });
    expect(r).toEqual({ dry_run: false, leads: 3, logs: 0, events: 0 });
    expect(spy).toHaveBeenCalledWith({ olderThan: T0 - 10 * 86_400_000, dryRun: false });
    expect(store.logs).toHaveLength(1);
    expect(store.logs[0]).toMatchObject({ kind: 'retention', trigger_source: 'cron', outcome: 'success', meta: { leads: 3 } });
  });

  it('runRetention logs an error and rethrows when the repository fails', async () => {
    const store = emptyStore();
    const repos = createFakeRepos(store);
    repos.leadReads.purgeExpired = async () => { throw new Error('boom with secret@example.com'); };
    await expect(runRetention({} as Env, { dryRun: false, trigger: 'manual' }, { repos, now: () => T0 })).rejects.toThrow();
    expect(store.logs[0]).toMatchObject({ outcome: 'error' });
    expect(JSON.stringify(store.logs)).not.toContain('example.com');
  });
});
