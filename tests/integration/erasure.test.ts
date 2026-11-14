/**
 * Erasure end to end: DELETE /api/admin/leads/:id removes the Airtable record FIRST and the D1 rows only afterwards.
 * An Airtable 404 or 5xx blocks the erasure with 502 and leaves the lead in place.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startWorker } from './support/harness';
import type { Worker } from './support/harness';
import { AT_BASE, AT_TABLE, airtableVars, startAirtable } from './support/mocks';
import type { AirtableControl } from './support/mocks';

let w: Worker;
let at: AirtableControl;

beforeAll(async () => {
  at = await startAirtable();
  w = await startWorker({ vars: airtableVars(at.mock) });
});
afterAll(async () => {
  await w?.stop();
  await at?.mock.stop();
});
beforeEach(async () => {
  await at.reset();
});

const leadRows = (id: string): number => w.sql<{ n: number }>('SELECT COUNT(*) AS n FROM leads WHERE id = ?', id)[0]!.n;

/** Submits a lead, syncs it to the Airtable mock, and returns its id and the Airtable record id. */
async function syncedLead(): Promise<{ id: string; recordId: string }> {
  const { lead } = await w.submitLead();
  expect(lead).not.toBeNull();
  const p = await w.admin('/outbox/process', { method: 'POST', body: {} });
  expect(p.status).toBe(200);
  const row = w.sql<{ status: string; external_ref: string | null }>(
    "SELECT status, external_ref FROM outbox WHERE lead_id = ? AND destination = 'airtable_sync'", lead!.id,
  )[0]!;
  expect(row.status).toBe('delivered');
  expect(row.external_ref).toBeTruthy();
  return { id: lead!.id, recordId: row.external_ref! };
}

describe('erasure with Airtable', () => {
  it('deletes the Airtable record first, then the lead in D1', async () => {
    const { id, recordId } = await syncedLead();
    expect(await at.records()).toHaveLength(1);
    const res = await w.admin(`/leads/${id}`, { method: 'DELETE' });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toEqual({ ok: true, deleted: true });
    const del = (await at.requests()).filter((r) => r.method === 'DELETE');
    expect(del).toHaveLength(1);
    expect(del[0].path).toBe(`/v0/${AT_BASE}/${AT_TABLE}/${recordId}`);
    expect(del[0].status).toBe(200);
    expect(await at.records()).toHaveLength(0);
    expect(leadRows(id)).toBe(0);
    expect(w.sql<{ n: number }>('SELECT COUNT(*) AS n FROM outbox WHERE lead_id = ?', id)[0]!.n).toBe(0);
    expect(w.sql<{ n: number }>('SELECT COUNT(*) AS n FROM lead_answers WHERE lead_id = ?', id)[0]!.n).toBe(0);
  });

  it('Airtable 5xx blocks the erasure: 502, lead and record both kept; retry then succeeds', async () => {
    const { id } = await syncedLead();
    await at.config({ mode: 'server_error', times: 1 });
    const blocked = await w.admin(`/leads/${id}`, { method: 'DELETE' });
    expect(blocked.status).toBe(502);
    expect(blocked.json.error.code).toBe('UPSTREAM_FAILED');
    expect(leadRows(id)).toBe(1);
    expect(await at.records()).toHaveLength(1);
    // the failure message never carries Airtable's body or the token
    expect(JSON.stringify(blocked.json)).not.toMatch(/patINTEGRATION|SERVICE_UNAVAILABLE/);
    const retry = await w.admin(`/leads/${id}`, { method: 'DELETE' });
    expect(retry.status).toBe(200);
    expect(leadRows(id)).toBe(0);
    expect(await at.records()).toHaveLength(0);
  });

  it('Airtable 404 (record already gone) blocks the erasure with 502 and keeps the lead', async () => {
    const { id, recordId } = await syncedLead();
    expect(await at.deleteRecord(AT_BASE, AT_TABLE, recordId)).toBe(200);
    const res = await w.admin(`/leads/${id}`, { method: 'DELETE' });
    expect(res.status).toBe(502);
    expect(res.json.error.code).toBe('UPSTREAM_FAILED');
    expect(leadRows(id)).toBe(1);
  });

  it('a lead that never reached Airtable is erased locally without calling Airtable', async () => {
    const { lead } = await w.submitLead(); // not processed: outbox row still pending
    const res = await w.admin(`/leads/${lead!.id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect((await at.requests()).filter((r) => r.method === 'DELETE')).toHaveLength(0);
    expect(leadRows(lead!.id)).toBe(0);
  });

  it('unknown lead id is 404', async () => {
    expect((await w.admin('/leads/does-not-exist', { method: 'DELETE' })).status).toBe(404);
  });
});
