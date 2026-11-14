/**
 * Retention end to end against a real local Worker + local D1: dry run is the default and changes nothing; a real run
 * purges expired leads, prunes old logs / funnel events / DELIVERED outbox rows, and keeps everything else.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAY_MS, startWorker, waitUntil } from './support/harness';
import type { Worker } from './support/harness';
import { startReceiver } from './support/receiver';
import type { Receiver } from './support/receiver';

let w: Worker;
let hook: Receiver;

beforeAll(async () => {
  hook = await startReceiver();
  w = await startWorker({ vars: { LEAD_WEBHOOK_URL: `${hook.url}/hook`, LEAD_WEBHOOK_SECRET: 'integration-webhook-secret' } });
});
afterAll(async () => {
  await w?.stop();
  await hook?.stop();
});

const count = (table: string, where = '1=1'): number => w.sql<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)[0]!.n;

describe('retention', () => {
  it('dry run is the default and deletes nothing; a real run deletes only what is expired', async () => {
    const old = (await w.submitLead()).lead!;
    const fresh = (await w.submitLead()).lead!;
    expect(old && fresh).toBeTruthy();
    // inline webhook delivery marks both outbox rows delivered
    await waitUntil(() => count('outbox', "status = 'delivered'") === 2);

    // a funnel event batch, then age everything that belongs to the "old" lead by 40 days
    const ev = await w.request('/api/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        session_id: crypto.randomUUID(), funnel_id: 'ssd-qualification', funnel_version: '1.0.0', variant: 'default',
        events: [{ name: 'step_view', step_key: 'visit', step_index: 5, at: new Date().toISOString() }],
      }),
    });
    expect(ev.status).toBe(202);
    const now = Date.now();
    const aged = now - 40 * DAY_MS;
    w.sql('UPDATE leads SET purge_after = ? WHERE id = ?', now - 1000, old.id);
    w.sql('UPDATE execution_logs SET created_at = ? WHERE lead_id = ?', aged, old.id);
    w.sql('UPDATE outbox SET delivered_at = ?, updated_at = ? WHERE lead_id = ?', aged, aged, old.id);
    w.sql('UPDATE funnel_events SET created_at = ?', aged);

    const oldLogs = count('execution_logs', 'created_at < ?'.replace('?', String(now - 30 * DAY_MS)));
    expect(oldLogs).toBeGreaterThan(0);
    const before = { leads: count('leads'), logs: count('execution_logs'), outbox: count('outbox'), events: count('funnel_events') };

    // 1. no body, then an explicit dry_run:true -> counts only
    for (const body of [undefined, { dry_run: true }]) {
      const r = await w.admin('/retention/run', { method: 'POST', body: body ?? {} });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ ok: true, dry_run: true, leads: 1, events: 1, outbox: 1 });
      expect(r.json.logs).toBeGreaterThanOrEqual(oldLogs);
    }
    expect(w.sql<{ email: string | null }>('SELECT email FROM leads WHERE id = ?', old.id)[0]!.email).toBe(old.email);
    expect(count('outbox')).toBe(before.outbox);
    expect(count('funnel_events')).toBe(before.events);
    expect(count('execution_logs', `created_at < ${now - 30 * DAY_MS}`)).toBe(oldLogs);

    // 2. real run
    const real = await w.admin('/retention/run', { method: 'POST', body: { dry_run: false } });
    expect(real.status).toBe(200);
    expect(real.json).toMatchObject({ ok: true, dry_run: false, leads: 1, events: 1, outbox: 1 });

    const oldRow = w.sql<{ email: string | null; phone_e164: string | null; anonymized_at: number | null }>(
      'SELECT email, phone_e164, anonymized_at FROM leads WHERE id = ?', old.id,
    )[0]!;
    expect(oldRow.email).toBeNull();
    expect(oldRow.phone_e164).toBeNull();
    expect(oldRow.anonymized_at).not.toBeNull();
    expect(count('lead_answers', `lead_id = '${old.id}'`)).toBe(0);
    // the fresh lead is untouched
    expect(w.sql<{ email: string }>('SELECT email FROM leads WHERE id = ?', fresh.id)[0]!.email).toBe(fresh.email);
    expect(count('lead_answers', `lead_id = '${fresh.id}'`)).toBeGreaterThan(0);
    // old logs, old events and the old DELIVERED outbox row are gone; the fresh lead's outbox row stays
    expect(count('execution_logs', `created_at < ${now - 30 * DAY_MS}`)).toBe(0);
    expect(count('funnel_events')).toBe(0);
    expect(count('outbox', `lead_id = '${old.id}'`)).toBe(0);
    expect(count('outbox', `lead_id = '${fresh.id}'`)).toBe(1);
    // the run itself is logged, counts only
    const log = w.sql<{ meta: string }>("SELECT meta_json AS meta FROM execution_logs WHERE kind = 'retention' ORDER BY id DESC LIMIT 1")[0]!;
    expect(JSON.parse(log.meta)).toMatchObject({ dry_run: false, leads: 1, events: 1, outbox: 1 });
    expect(log.meta).not.toContain('@');

    // 3. idempotent
    const again = await w.admin('/retention/run', { method: 'POST', body: { dry_run: false } });
    expect(again.json).toMatchObject({ dry_run: false, leads: 0, events: 0, outbox: 0 });
  });

  it('never prunes dead or pending outbox rows, however old', async () => {
    const lead = (await w.submitLead()).lead!;
    await waitUntil(() => count('outbox', `lead_id = '${lead.id}' AND status = 'delivered'`) === 1);
    const aged = Date.now() - 60 * DAY_MS;
    w.sql("UPDATE outbox SET status = 'dead', updated_at = ?, delivered_at = NULL WHERE lead_id = ?", aged, lead.id);
    const r = await w.admin('/retention/run', { method: 'POST', body: { dry_run: false } });
    expect(r.json.outbox).toBe(0);
    expect(count('outbox', `lead_id = '${lead.id}' AND status = 'dead'`)).toBe(1);
  });

  it('rejects a non-boolean dry_run without touching anything', async () => {
    const r = await w.admin('/retention/run', { method: 'POST', body: { dry_run: 'false' } });
    expect(r.status).toBe(422);
  });
});
