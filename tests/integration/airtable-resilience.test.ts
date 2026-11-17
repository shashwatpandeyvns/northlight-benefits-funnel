/* eslint-disable @typescript-eslint/no-explicit-any -- rows and JSON from the Worker are untyped */
/** Airtable 5xx retry with backoff, and record-cap pause then operator resume, against the local Airtable mock. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { reportFailureLogsOnFail, startWorker, waitUntil } from './support/harness';
import type { Worker } from './support/harness';
import { airtableVars, startAirtable } from './support/mocks';
import type { AirtableControl } from './support/mocks';

let w: Worker;
let at: AirtableControl;

beforeAll(async () => {
  at = await startAirtable();
  w = await startWorker({ vars: airtableVars(at.mock, { AIRTABLE_MAX_RECORDS: '2' }) });
});
afterAll(async () => {
  await w?.stop();
  await at?.mock.stop();
});
beforeEach(async (ctx) => {
  reportFailureLogsOnFail(ctx, () => w);
  // Each test starts from a clean Airtable side: empty mock, no unfinished sync rows left by an earlier test,
  // and a fresh quota/pause row (recreated on first use), so the tests do not depend on order or on each other.
  await at.reset();
  w.sql("UPDATE outbox SET status = 'cancelled', locked_until = NULL WHERE destination = 'airtable_sync' AND status IN ('pending', 'processing')");
  w.sql("DELETE FROM destination_state WHERE destination = 'airtable_sync'");
});

const row = (leadId: string): any =>
  w.sql("SELECT status, attempts, next_attempt_at, last_error FROM outbox WHERE lead_id = ? AND destination = 'airtable_sync'", leadId)[0];

describe('Airtable 5xx', () => {
  it('retries with backoff: row stays pending with a future next_attempt_at, then delivers when Airtable recovers', async () => {
    await at.config({ mode: 'server_error', times: 2 });
    const before = Date.now();
    const { lead } = await w.submitLead(); // the post-submit run is attempt 1 and fails
    await waitUntil(() => row(lead!.id)?.status === 'pending' && row(lead!.id)?.attempts === 1);
    const r1 = row(lead!.id);
    expect(r1.status).toBe('pending');
    expect(r1.attempts).toBe(1);
    expect(r1.next_attempt_at).toBeGreaterThan(before + 10_000); // base backoff is 30 s with jitter

    // not due yet: another run does not call Airtable for this row
    const calls = (await at.requests()).length;
    await w.admin('/outbox/process', { method: 'POST', body: {} });
    expect((await at.requests()).length).toBe(calls);

    // make it due; second failure doubles the delay
    w.sql("UPDATE outbox SET next_attempt_at = 0 WHERE lead_id = ?", lead!.id);
    await w.admin('/outbox/process', { method: 'POST', body: {} });
    const r2 = row(lead!.id);
    expect(r2.attempts).toBe(2);
    expect(r2.status).toBe('pending');
    expect(r2.next_attempt_at - Date.now()).toBeGreaterThan(30_000);

    // recovery
    w.sql("UPDATE outbox SET next_attempt_at = 0 WHERE lead_id = ?", lead!.id);
    await w.admin('/outbox/process', { method: 'POST', body: {} });
    expect(row(lead!.id).status).toBe('delivered');
    expect(await at.records()).toHaveLength(1);
  });
});

describe('Airtable record cap', () => {
  it('pauses the destination on the cap, keeps rows pending, and resumes (with records_synced) after the operator frees space', async () => {
    await at.config({ recordCap: 2 });
    const leads = [];
    for (let i = 0; i < 3; i += 1) leads.push((await w.submitLead()).lead!);
    await w.admin('/outbox/process', { method: 'POST', body: {} });

    // the cap is detected at the start of the next run (records_synced >= max): second run pauses the destination
    await w.admin('/outbox/process', { method: 'POST', body: {} });
    const delivered = leads.filter((l) => row(l.id).status === 'delivered');
    const waiting = leads.filter((l) => row(l.id).status !== 'delivered');
    expect(delivered).toHaveLength(2);
    expect(waiting).toHaveLength(1);
    expect(row(waiting[0]!.id).status).toBe('pending'); // never lost

    const dest = (await w.admin('/destinations')).json.items.find((d: any) => d.destination === 'airtable_sync');
    expect(dest.pause_reason).not.toBeNull();
    expect(dest.pause_reason).toBe('record_cap');
    expect((await w.admin('/health')).json.destinations.find((d: any) => d.destination === 'airtable_sync').paused).toBe(true);

    // while paused, processing makes no further Airtable create calls
    const creates = (await at.requests()).filter((r) => r.method === 'POST').length;
    await w.sql("UPDATE outbox SET next_attempt_at = 0 WHERE status = 'pending'");
    await w.admin('/outbox/process', { method: 'POST', body: {} });
    expect((await at.requests()).filter((r) => r.method === 'POST').length).toBe(creates);

    // operator frees space in Airtable (raises the mock cap) and resumes, telling the Worker the real record count
    await at.config({ recordCap: 100 });
    const bad = await w.admin('/destinations/airtable_sync/resume', { method: 'POST', body: { records_synced: -1 } });
    expect(bad.status).toBe(422);
    const resumed = await w.admin('/destinations/airtable_sync/resume', { method: 'POST', body: { records_synced: 1 } });
    expect(resumed.status).toBe(200);
    expect(resumed.json.destination.pause_reason).toBeNull();
    expect((await w.admin('/health')).json.airtable.records_synced).toBe(1);

    w.sql("UPDATE outbox SET next_attempt_at = 0 WHERE status = 'pending'");
    await w.admin('/outbox/process', { method: 'POST', body: {} });
    expect(row(waiting[0]!.id).status).toBe('delivered');
    expect(await at.records()).toHaveLength(3);
  });
});
