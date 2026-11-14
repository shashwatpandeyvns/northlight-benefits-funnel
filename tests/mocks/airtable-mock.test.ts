import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AIRTABLE_FIELDS } from '@funnel/shared';
import { startAirtableMock } from './airtable-mock';
import type { AirtableMock, MockRecord, RecordedRequest } from './airtable-mock';

let mock: AirtableMock;
const TABLE = '/v0/appTEST000000001/Leads';
const TOKEN = 'patTESTtoken0001';

beforeAll(async () => {
  mock = await startAirtableMock({ port: 0 });
});
afterAll(async () => {
  await mock.stop();
});
beforeEach(async () => {
  await fetch(`${mock.url}/__reset`, { method: 'POST' });
});

const config = (body: unknown) =>
  fetch(`${mock.url}/__config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const requests = async (): Promise<RecordedRequest[]> => (await (await fetch(`${mock.url}/__requests`)).json()) as RecordedRequest[];
const records = async (): Promise<MockRecord[]> => (await (await fetch(`${mock.url}/__records`)).json()) as MockRecord[];

function fieldsFor(leadId: string): Record<string, string | boolean | null> {
  const f: Record<string, string | boolean | null> = {};
  for (const name of AIRTABLE_FIELDS) f[name] = null;
  f.lead_id = leadId;
  f.email = `${leadId}@example.com`;
  f.phone = '+15550100100';
  f.attorney_flag = false;
  return f;
}

function upsert(leadIds: string[], token: string | null = TOKEN) {
  return fetch(`${mock.url}${TABLE}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({
      performUpsert: { fieldsToMergeOn: ['lead_id'] },
      records: leadIds.map((id) => ({ fields: fieldsFor(id) })),
    }),
  });
}

describe('airtable mock', () => {
  it('creates records and records the request without the credential', async () => {
    const res = await upsert(['a', 'b']);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { createdRecords: string[]; updatedRecords: string[] };
    expect(body.createdRecords).toHaveLength(2);
    expect(body.updatedRecords).toHaveLength(0);
    const log = await requests();
    expect(log).toHaveLength(1);
    expect(log[0]!.status).toBe(200);
    expect(log[0]!.headers.authorization).toBe('Bearer [redacted]');
    expect(JSON.stringify(log)).not.toContain(TOKEN);
    expect(await records()).toHaveLength(2);
  });

  it('upserts on lead_id: the same lead is updated, never duplicated', async () => {
    await upsert(['same']);
    const second = (await (await upsert(['same'])).json()) as { createdRecords: string[]; updatedRecords: string[] };
    expect(second.createdRecords).toHaveLength(0);
    expect(second.updatedRecords).toHaveLength(1);
    expect(await records()).toHaveLength(1);
  });

  it('rejects more than 10 records, a missing merge field and a missing token', async () => {
    const many = await upsert(Array.from({ length: 11 }, (_, i) => `l${i}`));
    expect(many.status).toBe(422);
    const noMerge = await fetch(`${mock.url}${TABLE}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ records: [{ fields: fieldsFor('x') }] }),
    });
    expect(noMerge.status).toBe(422);
    expect((await upsert(['y'], null)).status).toBe(401);
    expect(await records()).toHaveLength(0);
  });

  it.each([
    ['rate_limit', 429, 'RATE_LIMIT_REACHED'],
    ['monthly_limit', 429, 'PUBLIC_API_BILLING_LIMIT_EXCEEDED'],
    ['server_error', 500, 'SERVICE_UNAVAILABLE'],
    ['record_cap', 422, 'INVALID_REQUEST_BODY'],
    ['unauthorized', 401, 'AUTHENTICATION_REQUIRED'],
    ['unprocessable', 422, 'INVALID_VALUE_FOR_COLUMN'],
  ] as const)('mode %s answers %i with a distinct body and stores nothing', async (mode, status, type) => {
    await config({ mode });
    const res = await upsert(['m']);
    expect(res.status).toBe(status);
    expect(((await res.json()) as { error: { type: string } }).error.type).toBe(type);
    expect(await records()).toHaveLength(0);
    expect((await requests())[0]!.mode).toBe(mode);
  });

  it('times and sequence fall back to ok', async () => {
    await config({ mode: 'server_error', times: 2 });
    expect((await upsert(['t1'])).status).toBe(500);
    expect((await upsert(['t1'])).status).toBe(500);
    expect((await upsert(['t1'])).status).toBe(200);
    await config({ sequence: ['rate_limit', 'monthly_limit'] });
    expect((await upsert(['t2'])).status).toBe(429);
    expect((await upsert(['t2'])).status).toBe(429);
    expect((await upsert(['t2'])).status).toBe(200);
  });

  it('record cap blocks creations but still allows updates of existing leads', async () => {
    await config({ recordCap: 1 });
    expect((await upsert(['first'])).status).toBe(200);
    expect((await upsert(['second'])).status).toBe(422);
    expect((await upsert(['first'])).status).toBe(200);
    expect(await records()).toHaveLength(1);
  });

  it('timeout mode never answers; with applyBeforeTimeout the write is still applied (TC-AT6 shape)', async () => {
    await config({ mode: 'timeout', times: 1, applyBeforeTimeout: true, timeoutMs: 5000 });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300);
    await expect(
      fetch(`${mock.url}${TABLE}`, {
        method: 'PATCH',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ performUpsert: { fieldsToMergeOn: ['lead_id'] }, records: [{ fields: fieldsFor('lost-response') }] }),
      }),
    ).rejects.toThrow();
    clearTimeout(timer);
    const log = await requests();
    expect(log[0]!.status).toBe(0);
    expect(await records()).toHaveLength(1);
    // The retry upserts the same lead: still one record.
    const retry = (await (await upsert(['lost-response'])).json()) as { updatedRecords: string[] };
    expect(retry.updatedRecords).toHaveLength(1);
    expect(await records()).toHaveLength(1);
  });

  it('deletes a record and 404s on an unknown one', async () => {
    const created = (await (await upsert(['del'])).json()) as { createdRecords: string[] };
    const id = created.createdRecords[0]!;
    const headers = { authorization: `Bearer ${TOKEN}` };
    expect((await fetch(`${mock.url}${TABLE}/${id}`, { method: 'DELETE', headers })).status).toBe(200);
    expect((await fetch(`${mock.url}${TABLE}/${id}`, { method: 'DELETE', headers })).status).toBe(404);
    expect(await records()).toHaveLength(0);
  });

  it('/__reset clears requests, records and configuration', async () => {
    await config({ mode: 'server_error' });
    await upsert(['r']);
    await fetch(`${mock.url}/__reset`, { method: 'POST' });
    expect(await requests()).toHaveLength(0);
    expect((await upsert(['r'])).status).toBe(200);
  });

  it('control calls are not recorded as API requests; bad config is rejected', async () => {
    expect((await config({ mode: 'nonsense' })).status).toBe(400);
    expect(await requests()).toHaveLength(0);
  });
});
