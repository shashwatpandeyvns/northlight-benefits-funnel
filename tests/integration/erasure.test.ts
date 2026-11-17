/**
 * Erasure end to end: DELETE /api/admin/leads/:id removes the Airtable record FIRST and the D1 rows only afterwards.
 * An Airtable 5xx blocks the erasure with 502 and leaves the lead in place; a 404 (record already gone) counts as success.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startWorker, waitUntil } from './support/harness';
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
    expect(res.json).toEqual({ ok: true, deleted: true, airtable: 'deleted' });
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

  it('Airtable 404 (record already gone) counts as success: the lead is erased and reported already_deleted', async () => {
    const { id, recordId } = await syncedLead();
    expect(await at.deleteRecord(AT_BASE, AT_TABLE, recordId)).toBe(200);
    const res = await w.admin(`/leads/${id}`, { method: 'DELETE' });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json).toEqual({ ok: true, deleted: true, airtable: 'already_deleted' });
    const del = (await at.requests()).filter((r) => r.method === 'DELETE');
    expect(del.at(-1)?.status).toBe(404);
    expect(leadRows(id)).toBe(0);
  });

  it('a lead that never reached Airtable is erased locally without calling Airtable', async () => {
    await at.config({ mode: 'server_error', times: 1 });
    const { lead } = await w.submitLead(); // the post-submit Airtable attempt fails: row stays pending, no record
    await waitUntil(() => w.sql<{ status: string; attempts: number }>("SELECT status, attempts FROM outbox WHERE lead_id = ? AND destination = 'airtable_sync'", lead!.id)[0]?.status === 'pending' && w.sql<{ attempts: number }>("SELECT attempts FROM outbox WHERE lead_id = ? AND destination = 'airtable_sync'", lead!.id)[0]!.attempts === 1);
    const res = await w.admin(`/leads/${lead!.id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.json.airtable).toBe('not_synced');
    expect((await at.requests()).filter((r) => r.method === 'DELETE')).toHaveLength(0);
    expect(leadRows(lead!.id)).toBe(0);
  });

  it('retention deletes the mirrored Airtable record before anonymizing, then drops the sync row', async () => {
    const { id, recordId } = await syncedLead();
    const before = w.sql<{ calls_used: number; records_synced: number }>(
      "SELECT calls_used, records_synced FROM destination_state WHERE destination = 'airtable_sync'",
    )[0]!;
    w.sql('UPDATE leads SET purge_after = ? WHERE id = ?', Date.now() - 1000, id);
    const res = await w.admin('/retention/run', { method: 'POST', body: { dry_run: false } });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.airtable).toMatchObject({ deleted: 1, deferred: 0 });
    const del = (await at.requests()).filter((r) => r.method === 'DELETE');
    expect(del.map((r) => r.path)).toContain(`/v0/${AT_BASE}/${AT_TABLE}/${recordId}`);
    expect(await at.records()).toHaveLength(0);
    const lead = w.sql<{ email: string | null; anonymized_at: number | null }>('SELECT email, anonymized_at FROM leads WHERE id = ?', id)[0]!;
    expect(lead.email).toBeNull();
    expect(lead.anonymized_at).not.toBeNull();
    expect(w.sql<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE lead_id = ? AND destination = 'airtable_sync'", id)[0]!.n).toBe(0);
    const after = w.sql<{ calls_used: number; records_synced: number }>(
      "SELECT calls_used, records_synced FROM destination_state WHERE destination = 'airtable_sync'",
    )[0]!;
    expect(after.calls_used).toBe(before.calls_used + 1);
    expect(after.records_synced).toBe(Math.max(0, before.records_synced - 1));
  });

  it('retention leaves the lead un-anonymized when the Airtable delete fails, and retries on the next run', async () => {
    const { id } = await syncedLead();
    w.sql('UPDATE leads SET purge_after = ? WHERE id = ?', Date.now() - 1000, id);
    await at.config({ mode: 'server_error', times: 1 });
    const first = await w.admin('/retention/run', { method: 'POST', body: { dry_run: false } });
    expect(first.json.airtable).toMatchObject({ deleted: 0, deferred: 1 });
    expect(w.sql<{ email: string | null }>('SELECT email FROM leads WHERE id = ?', id)[0]!.email).not.toBeNull();
    const log = w.sql<{ error_code: string; message: string | null }>(
      "SELECT error_code, message FROM execution_logs WHERE kind = 'retention' AND lead_id = ? ORDER BY id DESC", id,
    )[0]!;
    expect(log.error_code).toBe('airtable_delete_failed');
    expect(log.message).toBeNull();
    const second = await w.admin('/retention/run', { method: 'POST', body: { dry_run: false } });
    expect(second.json.airtable).toMatchObject({ deleted: 1, deferred: 0 });
    expect(w.sql<{ email: string | null }>('SELECT email FROM leads WHERE id = ?', id)[0]!.email).toBeNull();
  });

  it('unknown lead id is 404', async () => {
    expect((await w.admin('/leads/does-not-exist', { method: 'DELETE' })).status).toBe(404);
  });
});
