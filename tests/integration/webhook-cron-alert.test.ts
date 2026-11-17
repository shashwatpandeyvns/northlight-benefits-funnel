/* eslint-disable @typescript-eslint/no-explicit-any -- rows and JSON from the Worker are untyped */
/**
 * Signed webhook verified receiver-side, the REAL scheduled handler for both cron expressions, and the optional
 * Slack-compatible failure alert (PII-free) against a local receiver.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CRON_OUTBOX, CRON_RETENTION, reportFailureLogsOnFail, startWorker, waitUntil } from './support/harness';
import type { Worker } from './support/harness';
import { startReceiver } from './support/receiver';
import type { Receiver } from './support/receiver';
import { airtableVars, startAirtable } from './support/mocks';
import type { AirtableControl } from './support/mocks';

const SECRET = 'integration-webhook-secret';
let w: Worker;
let hook: Receiver;
let slack: Receiver;
let at: AirtableControl;

beforeAll(async () => {
  hook = await startReceiver();
  slack = await startReceiver();
  at = await startAirtable();
  w = await startWorker({
    vars: {
      LEAD_WEBHOOK_URL: `${hook.url}/hook`,
      LEAD_WEBHOOK_SECRET: SECRET,
      SLACK_WEBHOOK_URL: `${slack.url}/slack`,
      ...airtableVars(at.mock),
    },
  });
});
afterAll(async () => {
  await w?.stop();
  await hook?.stop();
  await slack?.stop();
  await at?.mock.stop();
});
beforeEach(async (ctx) => {
  reportFailureLogsOnFail(ctx, () => w);
  hook.reset();
  slack.reset();
  await at.reset();
});

const count = (table: string, where = '1=1'): number => w.sql<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)[0]!.n;

/** What a real receiver does: recompute HMAC-SHA256 over "<timestamp>.<raw body>" and compare in constant time. */
function verifies(req: { headers: Record<string, string>; rawBody: string }, secret: string): boolean {
  const ts = req.headers['x-timestamp'] ?? '';
  const sig = req.headers['x-signature'] ?? '';
  if (!sig.startsWith('v1=')) return false;
  const expected = createHmac('sha256', secret).update(`${ts}.${req.rawBody}`).digest('hex');
  const got = sig.slice(3);
  return got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

describe('webhook', () => {
  it('delivers a signed lead.created whose HMAC verifies at the receiver, and rejects tampering', async () => {
    const { lead } = await w.submitLead();
    await waitUntil(() => hook.requests().length >= 1);
    const req = hook.requests()[0]!;
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/hook');
    expect(req.headers['x-event-type']).toBe('lead.created');
    expect(req.headers['x-event-id']).toBeTruthy();
    expect(req.headers['x-attempt']).toBe('1');
    expect(Number(req.headers['x-timestamp'])).toBeGreaterThan(0);
    expect(verifies(req, SECRET)).toBe(true);
    expect(verifies(req, 'wrong-secret')).toBe(false);
    expect(verifies({ ...req, rawBody: req.rawBody.replace('Ada', 'Eve') }, SECRET)).toBe(false);
    expect(req.rawBody).toContain(lead!.email);
    await waitUntil(() => count('outbox', `lead_id = '${lead!.id}' AND destination = 'webhook' AND status = 'delivered'`) === 1);
  });

  it('a failing receiver leaves the row retrying (never lost), then a later run delivers it', async () => {
    hook.setStatus(500);
    const { lead } = await w.submitLead();
    // attempts is incremented at claim time, before the request: wait for the COMPLETED failed attempt (row back to
    // pending with the 500 recorded), or the reset below could race the inline run's own markRetry.
    await waitUntil(
      () => count('outbox', `lead_id = '${lead!.id}' AND destination = 'webhook' AND status = 'pending' AND last_status_code = 500`) === 1,
    );
    expect(count('outbox', `lead_id = '${lead!.id}' AND destination = 'webhook' AND status = 'delivered'`)).toBe(0);
    hook.setStatus(200);
    w.sql("UPDATE outbox SET next_attempt_at = 0 WHERE lead_id = ? AND destination = 'webhook'", lead!.id);
    expect((await w.scheduled(CRON_OUTBOX)).status).toBe(200);
    await waitUntil(() => count('outbox', `lead_id = '${lead!.id}' AND destination = 'webhook' AND status = 'delivered'`) === 1);
    const last = hook.requests().at(-1)!;
    expect(verifies(last, SECRET)).toBe(true);
    expect(Number(last.headers['x-attempt'])).toBeGreaterThanOrEqual(2);
  });
});

describe('scheduled handler (real, via --test-scheduled)', () => {
  it('outbox cron expression processes pending Airtable rows and records a cron_run', async () => {
    await at.config({ mode: 'server_error', times: 1 });
    const { lead } = await w.submitLead(); // post-submit Airtable attempt fails, so the cron has work to do
    await waitUntil(() => count('outbox', `lead_id = '${lead!.id}' AND destination = 'airtable_sync' AND status = 'pending' AND attempts = 1`) === 1);
    w.sql("UPDATE outbox SET next_attempt_at = 0 WHERE lead_id = ? AND destination = 'airtable_sync'", lead!.id);
    const res = await w.scheduled(CRON_OUTBOX);
    expect(res.status).toBe(200);
    await waitUntil(() => count('outbox', `lead_id = '${lead!.id}' AND destination = 'airtable_sync' AND status = 'delivered'`) === 1);
    expect(await at.records()).toHaveLength(1);
    const run = w.sql<{ trigger_source: string }>("SELECT trigger_source FROM execution_logs WHERE kind = 'cron_run' ORDER BY id DESC LIMIT 1")[0];
    expect(run?.trigger_source).toBe('cron');
    const health = await w.admin('/health');
    expect(health.json.last_cron_run).toBeTruthy();
  });

  it('retention cron expression really deletes expired data (not a dry run)', async () => {
    const { lead } = await w.submitLead();
    w.sql('UPDATE leads SET purge_after = ? WHERE id = ?', Date.now() - 1000, lead!.id);
    const res = await w.scheduled(CRON_RETENTION);
    expect(res.status).toBe(200);
    await waitUntil(() => w.sql<{ email: string | null }>('SELECT email FROM leads WHERE id = ?', lead!.id)[0]!.email === null);
    const log = w.sql<{ trigger_source: string; meta_json: string }>("SELECT trigger_source, meta_json FROM execution_logs WHERE kind = 'retention' ORDER BY id DESC LIMIT 1")[0]!;
    expect(log.trigger_source).toBe('cron');
    expect(JSON.parse(log.meta_json).dry_run).toBe(false);
  });

  it('the two cron expressions are not interchangeable (retention does not run on the outbox cron)', async () => {
    const { lead } = await w.submitLead();
    w.sql('UPDATE leads SET purge_after = ? WHERE id = ?', Date.now() - 1000, lead!.id);
    await w.scheduled(CRON_OUTBOX);
    await waitUntil(() => count('execution_logs', "kind = 'cron_run'") > 0);
    expect(w.sql<{ email: string | null }>('SELECT email FROM leads WHERE id = ?', lead!.id)[0]!.email).toBe(lead!.email);
  });
});

describe('Slack-compatible alert', () => {
  it('sends one PII-free message when a row goes dead, and nothing when everything succeeds', async () => {
    await at.config({ mode: 'ok' });
    const { lead } = await w.submitLead();
    await w.scheduled(CRON_OUTBOX);
    await waitUntil(() => count('outbox', `lead_id = '${lead!.id}' AND status = 'delivered'`) >= 2);
    expect(slack.requests()).toHaveLength(0);

    // a permanent Airtable failure (422) kills the row immediately
    await at.config({ mode: 'unprocessable' });
    const bad = await w.submitLead();
    const p = await w.admin('/outbox/process', { method: 'POST', body: {} });
    expect(p.status).toBe(200);
    await waitUntil(() => slack.requests().length >= 1);
    const msg = slack.requests()[0]!;
    expect(msg.path).toBe('/slack');
    const text = JSON.parse(msg.rawBody).text as string;
    expect(text).toMatch(/airtable_sync/);
    expect(text).not.toContain(bad.lead!.email);
    expect(text).not.toContain('@');
    expect(text).not.toContain(bad.lead!.id);
    expect(count('outbox', `lead_id = '${bad.lead!.id}' AND destination = 'airtable_sync' AND status = 'dead'`)).toBe(1);

    // listing and replaying the dead row
    const dead = await w.admin('/outbox?status=dead');
    expect(dead.json.items.some((i: any) => i.lead_id === bad.lead!.id)).toBe(true);
    await at.config({ mode: 'ok' });
    const rep = await w.admin('/outbox/replay', { method: 'POST', body: { status: 'dead', destination: 'airtable_sync' } });
    expect(rep.json.replayed).toBeGreaterThanOrEqual(1);
    await w.admin('/outbox/process', { method: 'POST', body: {} });
    await waitUntil(() => count('outbox', `lead_id = '${bad.lead!.id}' AND destination = 'airtable_sync' AND status = 'delivered'`) === 1);
  });

  it('an unreachable Slack URL never breaks delivery processing', async () => {
    await slack.stop();
    const { lead } = await w.submitLead();
    const p = await w.admin('/outbox/process', { method: 'POST', body: {} });
    expect(p.status).toBe(200);
    expect(count('outbox', `lead_id = '${lead!.id}' AND destination = 'airtable_sync'`)).toBe(1);
  });
});
