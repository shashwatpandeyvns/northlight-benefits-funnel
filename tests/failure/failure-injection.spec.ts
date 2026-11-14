/**
 * Failure-injection suite (WP-D part 2). Worker on 8791 with Airtable (budget 6 calls/month), Meta and a DEAD webhook
 * (port 8799, nothing listens). Airtable mock 8797, Meta mock 8798. Tests run serially and share state on purpose:
 * the Airtable budget is cumulative.
 *
 * Invariants asserted in every scenario: the visitor gets 200; the lead is stored; no outbox row is lost
 * (never an unexpected `dead`/missing row); Airtable calls stay within budget.
 */
import { expect, test } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { AIRTABLE_FIELDS, FUNNEL_ID, FUNNEL_VERSION, currentConsent } from '@funnel/shared';
import { happyWalk } from '../e2e/support/paths';

const AT = 'http://127.0.0.1:8797';
const META = 'http://127.0.0.1:8798';
const BUDGET = 6;
const auth = { authorization: 'Bearer e2e-admin-token-not-a-secret' };

test.describe.configure({ mode: 'serial' });

let resumeClaimed = -1;
let airtableTally = 0; // Airtable mock requests seen before each reset

interface Outbox {
  id: string;
  lead_id: string;
  destination: string;
  status: string;
  attempts: number;
  event_id: string;
  next_attempt_at: number;
}
interface AtReq {
  method: string;
  body: { records?: Array<{ fields: Record<string, unknown> }>; performUpsert?: { fieldsToMergeOn: string[] } };
  mode: string;
  status: number;
}

async function atRequests(request: APIRequestContext): Promise<AtReq[]> {
  return (await (await request.get(`${AT}/__requests`)).json()) as AtReq[];
}
async function metaRequests(request: APIRequestContext): Promise<Array<{ body: { data: Array<{ event_id: string; event_name: string }> } }>> {
  return (await (await request.get(`${META}/__requests`)).json()) as never;
}
async function resetMocks(request: APIRequestContext): Promise<void> {
  airtableTally += (await atRequests(request)).length;
  await request.post(`${AT}/__reset`);
  await request.post(`${META}/__reset`);
}

let n = 0;
async function submitLead(request: APIRequestContext): Promise<{ status: number; ms: number; email: string; id?: string }> {
  n += 1;
  const email = `fi-${randomUUID().slice(0, 10)}@example.com`;
  const walk = happyWalk();
  const body = {
    funnel_id: FUNNEL_ID,
    funnel_version: FUNNEL_VERSION,
    variant: 'default',
    start: { answer: 'yes', age_threshold: 40 },
    answers: walk.map((s) => ({ question_id: s.id, value: s.value })),
    contact: { email, first_name: 'Ada', last_name: 'Example', phone: `(212) 555-01${String(n % 100).padStart(2, '0')}` },
    consents: [{ type: 'contact_tcpa', granted: true, text_version: currentConsent('contact_tcpa').version }],
    attribution: {},
    client: {
      started_at: new Date(Date.now() - 20_000).toISOString(),
      submitted_at: new Date().toISOString(),
      page_url: 'http://127.0.0.1:8791/',
    },
  };
  const t0 = Date.now();
  const res = await request.post('/api/leads', { data: body, headers: { 'idempotency-key': randomUUID() } });
  const ms = Date.now() - t0;
  const status = res.status();
  // the public response carries no lead id (by design): look it up through the admin API
  const list = await request.get('/api/admin/leads?limit=200', { headers: auth });
  const items = ((await list.json()) as { items: Array<{ id: string; email: string }> }).items;
  return { status, ms, email, id: items.find((l) => l.email === email)?.id };
}

async function leadEmails(request: APIRequestContext): Promise<string[]> {
  const res = await request.get('/api/admin/leads?limit=200', { headers: auth });
  return ((await res.json()) as { items: Array<{ email: string }> }).items.map((l) => l.email);
}
async function outbox(request: APIRequestContext, destination?: string): Promise<Outbox[]> {
  const res = await request.get(`/api/admin/outbox?limit=200${destination ? `&destination=${destination}` : ''}`, { headers: auth });
  return ((await res.json()) as { items: Outbox[] }).items;
}
async function destination(request: APIRequestContext, name: string): Promise<Record<string, unknown>> {
  const res = await request.get('/api/admin/destinations', { headers: auth });
  const items = ((await res.json()) as { items: Array<Record<string, unknown>> }).items;
  return items.find((d) => d.destination === name)!;
}
async function processNow(request: APIRequestContext): Promise<Record<string, number>> {
  const res = await request.post('/api/admin/outbox/process', { headers: auth, data: { limit: 100 } });
  expect(res.status()).toBe(200);
  return (await res.json()) as Record<string, number>;
}
/** Retry rows wait for backoff (about 30 s); replay of pending rows makes them due now. */
async function makePendingDue(request: APIRequestContext): Promise<void> {
  for (const d of ['meta_capi', 'webhook']) {
    await request.post('/api/admin/outbox/replay', { headers: auth, data: { status: 'pending', destination: d } });
  }
}

test.beforeAll(async ({ request }) => {
  await request.post(`${AT}/__reset`);
  await request.post(`${META}/__reset`);
});

test('F1 Meta mock answers 500 and webhook is down: visitor gets 200, lead stored, rows retry (not lost), Meta recovers', async ({ request }) => {
  await resetMocks(request);
  await request.post(`${META}/__config`, { data: { status: 500, times: 1 } });
  const r = await submitLead(request);
  expect(r.status).toBe(200);
  expect(r.ms, 'response must not wait for Meta or webhook').toBeLessThan(5_000);
  expect(await leadEmails(request)).toContain(r.email);

  await expect
    .poll(
      async () => {
        const o = (await outbox(request, 'meta_capi')).find((x) => x.lead_id === r.id);
        return o !== undefined && o.attempts >= 1 && o.status !== 'processing';
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const metaRow = (await outbox(request, 'meta_capi')).find((o) => o.lead_id === r.id)!;
  expect(metaRow.status, 'a single 500 is retried, not dead').toBe('pending');
  const hookRow = (await outbox(request, 'webhook')).find((o) => o.lead_id === r.id);
  expect(hookRow, 'webhook row exists even though the receiver is down').toBeDefined();
  expect(['pending', 'processing']).toContain(hookRow!.status);

  await makePendingDue(request);
  await processNow(request);
  await expect
    .poll(async () => (await outbox(request, 'meta_capi')).find((o) => o.lead_id === r.id)?.status, { timeout: 20_000 })
    .toBe('delivered');
  const reqs = await metaRequests(request);
  const eventIds = reqs.flatMap((q) => q.body.data.map((d) => d.event_id));
  expect(reqs.length).toBeGreaterThanOrEqual(2);
  expect(new Set(eventIds).size, 'retry reuses the same event_id').toBe(1);
  const hookAfter = (await outbox(request, 'webhook')).find((o) => o.lead_id === r.id)!;
  expect(hookAfter.status).not.toBe('delivered');
  expect(hookAfter.status).not.toBe('dead');
});

test('F2 Meta mock hangs (timeout): response is not delayed, lead stored, row stays retryable, delivered after recovery', async ({ request }) => {
  await resetMocks(request);
  await request.post(`${META}/__config`, { data: { hang: true, hangMs: 25_000 } });
  const r = await submitLead(request);
  expect(r.status).toBe(200);
  expect(r.ms).toBeLessThan(5_000);
  expect(await leadEmails(request)).toContain(r.email);
  // the adapter timeout is 10 s
  await expect
    .poll(
      async () => {
        const o = (await outbox(request, 'meta_capi')).find((x) => x.lead_id === r.id);
        return o !== undefined && o.attempts >= 1 && o.status !== 'processing';
      },
      { timeout: 25_000 },
    )
    .toBe(true);
  const row = (await outbox(request, 'meta_capi')).find((o) => o.lead_id === r.id)!;
  expect(row.status).toBe('pending');
  await request.post(`${META}/__config`, { data: { hang: false, status: 200 } });
  await makePendingDue(request);
  await processNow(request);
  await expect
    .poll(async () => (await outbox(request, 'meta_capi')).find((o) => o.lead_id === r.id)?.status, { timeout: 20_000 })
    .toBe('delivered');
});

test('F3 Airtable 429 rate limit: nothing lost, one call, pause honoured, resumes and syncs in one call', async ({ request }) => {
  await resetMocks(request);
  const a = await submitLead(request);
  const b = await submitLead(request);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  const pendingBefore = (await outbox(request, 'airtable_sync')).filter((o) => o.status === 'pending');
  expect(pendingBefore.length).toBeGreaterThanOrEqual(2);
  expect(await atRequests(request), 'inline runs never call Airtable').toHaveLength(0);

  await request.post(`${AT}/__config`, { data: { mode: 'rate_limit', times: 1 } });
  const run1 = await processNow(request);
  expect(run1.deferred).toBeGreaterThanOrEqual(2);
  expect(await atRequests(request)).toHaveLength(1);
  const d1 = await destination(request, 'airtable_sync');
  expect(d1.pause_reason).toBe('rate_limit');
  expect(d1.paused_until).not.toBeNull();
  const stillPending = (await outbox(request, 'airtable_sync')).filter((o) => o.status === 'pending');
  expect(stillPending.length).toBe(pendingBefore.length);
  expect(stillPending.every((o) => o.attempts === 0), '429 gives the attempt back').toBe(true);

  await processNow(request);
  await processNow(request);
  expect(await atRequests(request), 'paused: zero additional calls').toHaveLength(1);

  await request.post('/api/admin/destinations/airtable_sync/resume', { headers: auth, data: {} });
  const run2 = await processNow(request);
  // DEFECT D-2 (see RESULTS.md): deferral also pushes each row's next_attempt_at to the pause end, so an admin resume
  // does not make the rows due. Soft assertion: reported as a failure, the flow continues with a replay.
  resumeClaimed = run2.claimed ?? -1; // asserted in F7 so a failure here does not skip the remaining serial tests
  await request.post('/api/admin/outbox/replay', { headers: auth, data: { status: 'pending', destination: 'airtable_sync' } });
  const run3 = await processNow(request);
  expect((run3.delivered ?? 0) + (run2.delivered ?? 0)).toBeGreaterThanOrEqual(2);
  const reqs = await atRequests(request);
  expect(reqs).toHaveLength(2);
  const last = reqs[1]!;
  expect(last.body.performUpsert?.fieldsToMergeOn).toEqual(['lead_id']);
  expect(last.body.records!.length).toBeLessThanOrEqual(10);
  for (const rec of last.body.records!) {
    for (const k of Object.keys(rec.fields)) expect(AIRTABLE_FIELDS as readonly string[]).toContain(k);
  }
  expect((await outbox(request, 'airtable_sync')).filter((o) => o.status === 'pending')).toHaveLength(0);
});

test('F4 Airtable monthly limit 429: paused until next UTC month, no further calls, rows kept, export still works', async ({ request }) => {
  await resetMocks(request);
  const a = await submitLead(request);
  expect(a.status).toBe(200);
  await request.post(`${AT}/__config`, { data: { mode: 'monthly_limit' } });
  await processNow(request);
  expect(await atRequests(request)).toHaveLength(1);
  const d = await destination(request, 'airtable_sync');
  expect(d.pause_reason).toBe('monthly_quota');
  const now = new Date();
  expect(new Date(String(d.paused_until)).getTime()).toBe(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  for (let i = 0; i < 3; i++) await processNow(request);
  expect(await atRequests(request), 'no calls while monthly-paused').toHaveLength(1);
  const rows = (await outbox(request, 'airtable_sync')).filter((o) => o.lead_id === a.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.status).toBe('pending');
  const exp = await request.get('/api/admin/leads/export?format=json', { headers: auth });
  expect(exp.status(), 'export reads D1 only').toBe(200);
  expect(await exp.text()).toContain(a.email);
});

test('F5 Airtable budget: total calls (mock requests and calls_used) never exceed the monthly budget', async ({ request }) => {
  await resetMocks(request);
  await request.post('/api/admin/destinations/airtable_sync/resume', { headers: auth, data: {} });
  for (let i = 0; i < BUDGET + 3; i++) {
    const r = await submitLead(request);
    expect(r.status).toBe(200);
    await processNow(request);
  }
  const total = airtableTally + (await atRequests(request)).length;
  const d = await destination(request, 'airtable_sync');
  console.warn(`F5: mock requests total=${total}, calls_used=${String(d.calls_used)}, pause=${String(d.pause_reason)}`);
  expect(total).toBeLessThanOrEqual(BUDGET);
  expect(Number(d.calls_used)).toBeLessThanOrEqual(BUDGET);
  expect(d.pause_reason).toBe('monthly_quota');
  const all = await outbox(request, 'airtable_sync');
  expect(all.filter((o) => o.status === 'dead')).toHaveLength(0);
  expect(all.filter((o) => o.status === 'pending').length).toBeGreaterThan(0);
});

test('F6 no lead is lost across the whole suite and no outbox row is dead', async ({ request }) => {
  const leads = await leadEmails(request);
  expect(leads.length).toBe(n);
  expect((await outbox(request)).filter((o) => o.status === 'dead')).toHaveLength(0);
});

test('F7 admin resume makes deferred Airtable rows claimable without a manual replay (defect D-2)', () => {
  expect(resumeClaimed, 'rows claimed by the first process run after resume').toBeGreaterThanOrEqual(2);
});
