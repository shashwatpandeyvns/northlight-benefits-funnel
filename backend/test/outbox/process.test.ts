/** TC-O1..TC-O12 against a fake Repositories, using the webhook and Meta senders with a mocked fetch. */
import { describe, expect, it } from 'vitest';
import { REQUEST_TIMEOUT_MS } from '../../src/integrations/common';
import { CLAIM_CHUNK, processOutbox } from '../../src/outbox';
import type { Env } from '../../src/env';
import { baseEnv, createWorld, json, metaEnv, mockFetch, type FakeWorld } from './fake-repos';

const webhookEnv = (over: Partial<Env> = {}): Env =>
  baseEnv({ LEAD_WEBHOOK_URL: 'https://hooks.example.com/lead', LEAD_WEBHOOK_SECRET: 'whsec-test', ...over });

function setup(destination: 'webhook' | 'meta_capi' = 'webhook', n = 1) {
  const w = createWorld();
  for (let i = 1; i <= n; i++) {
    w.addLead(`lead${i}`);
    w.addOutbox({ id: `ob${i}`, lead_id: `lead${i}`, destination });
  }
  return w;
}

const deps = (w: FakeWorld, f: typeof fetch) => ({ repos: w.repos, fetch: f, now: () => w.clock.now, random: () => 0.5 });
const run = (w: FakeWorld, env: Env, f: typeof fetch, opts = {}) =>
  processOutbox(env, { trigger: 'cron', ...opts }, deps(w, f));

describe('processOutbox', () => {
  it('TC-O1: 200 -> delivered, delivered_at set, one success log', async () => {
    const w = setup();
    const { fn } = mockFetch([() => json(200)]);
    const r = await run(w, webhookEnv(), fn);
    expect(r).toMatchObject({ claimed: 1, delivered: 1, retried: 0, dead: 0 });
    const row = w.outbox.get('ob1')!;
    expect(row.status).toBe('delivered');
    expect(row.delivered_at).toBe(w.clock.now);
    expect(w.logs.filter((l) => l.kind === 'delivery' && l.outcome === 'success')).toHaveLength(1);
  });

  it('TC-O2: 500 then 200 -> retry in backoff window, then delivered, two delivery logs', async () => {
    const w = setup();
    const { fn, calls } = mockFetch([() => json(500), () => json(200)]);
    await run(w, webhookEnv(), fn);
    const row = w.outbox.get('ob1')!;
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(row.next_attempt_at).toBe(w.clock.now + 30_000);
    // Not due yet: nothing happens.
    const idle = await run(w, webhookEnv(), fn);
    expect(idle.claimed).toBe(0);
    w.clock.now += 31_000;
    await run(w, webhookEnv(), fn);
    expect(w.outbox.get('ob1')!.status).toBe('delivered');
    expect(calls).toHaveLength(2);
    expect(w.logs.filter((l) => l.kind === 'delivery')).toHaveLength(2);
  });

  it('TC-O3: always 500 -> dead after max_attempts, schedule doubles', async () => {
    const w = setup();
    w.outbox.get('ob1')!.max_attempts = 4;
    const { fn } = mockFetch([() => json(500)]);
    const gaps: number[] = [];
    for (let i = 0; i < 6; i++) {
      await run(w, webhookEnv(), fn);
      const row = w.outbox.get('ob1')!;
      if (row.status === 'pending') {
        gaps.push(row.next_attempt_at - w.clock.now);
        w.clock.now = row.next_attempt_at;
      }
    }
    const row = w.outbox.get('ob1')!;
    expect(row.status).toBe('dead');
    expect(row.attempts).toBe(4);
    expect(gaps).toEqual([30_000, 60_000, 120_000]);
    expect(w.logs.filter((l) => l.outcome === 'dead')).toHaveLength(1);
  });

  it('TC-O4: 400 -> dead immediately', async () => {
    const w = setup();
    const { fn, calls } = mockFetch([() => json(400, { error: 'bad' })]);
    const r = await run(w, webhookEnv(), fn);
    expect(r.dead).toBe(1);
    expect(w.outbox.get('ob1')!.status).toBe('dead');
    expect(calls).toHaveLength(1);
  });

  it('TC-O5: network error and timeout are retryable', async () => {
    const w = setup('webhook', 2);
    const fail = (() => Promise.reject(new TypeError('boom'))) as unknown as typeof fetch;
    const r = await run(w, webhookEnv(), fail);
    expect(r.retried).toBe(2);
    expect(w.outbox.get('ob1')!.last_error).toBe('network_error');

    const w2 = setup();
    const hang = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
      })) as unknown as typeof fetch;
    const realSetTimeout = globalThis.setTimeout;
    // Shrink the 10 s timeout for the test only.
    globalThis.setTimeout = ((fnc: () => void, ms?: number) => realSetTimeout(fnc, ms === 10_000 ? 5 : ms)) as typeof setTimeout;
    try {
      const r2 = await run(w2, webhookEnv(), hang);
      expect(r2.retried).toBe(1);
      expect(w2.outbox.get('ob1')!.last_error).toBe('timeout');
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });

  it('TC-O6: two processors claim concurrently, each row sent once', async () => {
    const w = setup('webhook', 6);
    const { fn, calls } = mockFetch([() => json(200)]);
    const [a, b] = await Promise.all([
      run(w, webhookEnv(), fn, { limit: 6 }),
      run(w, webhookEnv(), fn, { limit: 6 }),
    ]);
    expect(a.claimed + b.claimed).toBe(6);
    expect(calls).toHaveLength(6);
  });

  it('TC-O7: crashed run (expired lease) is reclaimed later', async () => {
    const w = setup();
    const row = w.outbox.get('ob1')!;
    row.status = 'processing';
    row.attempts = 1;
    row.locked_until = w.clock.now + 60_000;
    const { fn } = mockFetch([() => json(200)]);
    expect((await run(w, webhookEnv(), fn)).claimed).toBe(0);
    w.clock.now += 61_000;
    const r = await run(w, webhookEnv(), fn);
    expect(r.delivered).toBe(1);
    expect(row.attempts).toBe(2);
  });

  it('TC-O8: replayed dead row is delivered on the next run', async () => {
    const w = setup();
    const { fn } = mockFetch([() => json(400), () => json(200)]);
    await run(w, webhookEnv(), fn);
    expect(w.outbox.get('ob1')!.status).toBe('dead');
    expect(await w.repos.outbox.replay('ob1', { now: w.clock.now, force: false })).toBe('replayed');
    expect(w.outbox.get('ob1')).toMatchObject({ status: 'pending', attempts: 0, replay_count: 1 });
    await run(w, webhookEnv(), fn);
    expect(w.outbox.get('ob1')!.status).toBe('delivered');
  });

  it('TC-O9: replay of processing or delivered needs force (invalid_state)', async () => {
    const w = setup();
    w.outbox.get('ob1')!.status = 'processing';
    expect(await w.repos.outbox.replay('ob1', { now: 1, force: false })).toBe('invalid_state');
    w.outbox.get('ob1')!.status = 'delivered';
    expect(await w.repos.outbox.replay('ob1', { now: 1, force: false })).toBe('invalid_state');
  });

  it('TC-O10: destination unconfigured at send time -> cancelled, no request', async () => {
    const w = setup('webhook');
    w.addLead('lead2');
    w.addOutbox({ id: 'ob2', lead_id: 'lead2', destination: 'meta_capi' });
    const { fn, calls } = mockFetch([() => json(200)]);
    const r = await run(w, baseEnv(), fn); // webhook unset, Meta disabled
    expect(r.cancelled).toBe(2);
    expect(calls).toHaveLength(0);
    expect(w.outbox.get('ob1')!.status).toBe('cancelled');
    expect(w.outbox.get('ob2')!.status).toBe('cancelled');
  });

  it('TC-O11: lead erased while pending -> nothing is sent', async () => {
    const w = setup();
    w.addLead('lead2');
    w.addOutbox({ id: 'ob2', lead_id: 'lead2', destination: 'webhook' });
    // Row removed with the lead: processor never sees it.
    w.eraseLead('lead2');
    // Lead removed but row remained (race): processor cancels instead of sending.
    w.addOutbox({ id: 'ob3', lead_id: 'ghost', destination: 'webhook' });
    const { fn, calls } = mockFetch([() => json(200)]);
    const r = await run(w, webhookEnv(), fn);
    expect(calls).toHaveLength(1);
    expect(r.cancelled).toBe(1);
    expect(w.outbox.get('ob3')!.status).toBe('cancelled');
    expect(w.outbox.has('ob2')).toBe(false);
  });

  it('TC-O12: at most OUTBOX_BATCH_SIZE rows per run, oldest first', async () => {
    const w = setup('webhook', 5);
    const { fn, calls } = mockFetch([() => json(200)]);
    const r = await run(w, webhookEnv({ OUTBOX_BATCH_SIZE: '3' }), fn);
    expect(r.claimed).toBe(3);
    expect(calls).toHaveLength(3);
    expect(['ob1', 'ob2', 'ob3'].every((id) => w.outbox.get(id)!.status === 'delivered')).toBe(true);
    expect(w.outbox.get('ob4')!.status).toBe('pending');
  });

  it('inline runs handle one lead and never claim airtable_sync', async () => {
    const w = setup('webhook', 2);
    w.addOutbox({ id: 'obA', lead_id: 'lead1', destination: 'airtable_sync' });
    const { fn, calls } = mockFetch([() => json(200)]);
    const env = webhookEnv({ AIRTABLE_ENABLED: 'true', AIRTABLE_BASE_ID: 'b', AIRTABLE_TABLE: 't', AIRTABLE_TOKEN: 'x' });
    const r = await processOutbox(env, { trigger: 'inline', leadId: 'lead1' }, deps(w, fn));
    expect(r.claimed).toBe(1);
    expect(calls).toHaveLength(1);
    expect(w.outbox.get('obA')!.status).toBe('pending');
    expect(w.outbox.get('obA')!.attempts).toBe(0);
    expect(w.outbox.get('ob2')!.status).toBe('pending');
  });

  it('never throws, even when repositories fail', async () => {
    const w = setup();
    w.repos.outbox.claimDue = async () => {
      throw new Error('db down');
    };
    const { fn } = mockFetch([() => json(200)]);
    const r = await run(w, webhookEnv(), fn);
    expect(r.claimed).toBe(0);
    const bad = await processOutbox(baseEnv(), { trigger: 'cron' }, { fetch: fn, now: () => 1 });
    expect(bad.claimed).toBe(0);
  });

  it('webhook is signed, carries stable event id, and never contains answers', async () => {
    const w = setup();
    const { fn, calls } = mockFetch([() => json(200)]);
    await run(w, webhookEnv(), fn);
    const c = calls[0]!;
    expect(c.headers['X-Event-Id']).toBe('lead-key-lead1');
    expect(c.headers['X-Signature']).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(c.body).not.toContain('SECRET-ANSWER');
    expect(c.body).not.toContain('answers');
    expect(JSON.parse(c.body).lead.contact.email).toBe('lead1@example.com');
  });

  it('webhook with a non-https URL is treated as unconfigured', async () => {
    const w = setup();
    const { fn, calls } = mockFetch([() => json(200)]);
    const r = await run(w, webhookEnv({ LEAD_WEBHOOK_URL: 'http://hooks.example.com/x' }), fn);
    expect(r.cancelled).toBe(1);
    expect(calls).toHaveLength(0);
  });

  it('stored errors carry the HTTP status only, never the receiver body', async () => {
    const w = setup('webhook', 2);
    const { fn } = mockFetch([
      () => new Response('bad lead1@example.com +1 555 010 0101 name=Ada', { status: 400 }),
      () => new Response('{"echo":"Ada Example","ssn_like":"12-34"}', { status: 503 }),
    ]);
    await run(w, webhookEnv(), fn);
    expect(w.outbox.get('ob1')!.last_error).toBe('HTTP 400');
    expect(w.outbox.get('ob2')!.last_error).toBe('HTTP 503');
    const logged = JSON.stringify(w.logs);
    expect(logged).not.toMatch(/example\.com|555|Ada|echo/);
  });

  it('meta_capi failures store the status only', async () => {
    const w = setup('meta_capi');
    const { fn } = mockFetch([() => new Response('{"error":{"message":"Invalid parameter fbp=fb.1.1700000000000.1234567890"}}', { status: 400 })]);
    await run(w, metaEnv(), fn);
    expect(w.outbox.get('ob1')).toMatchObject({ status: 'dead', last_error: 'HTTP 400', last_status_code: 400 });
    expect(JSON.stringify(w.logs)).not.toContain('fbp=');
  });

  it('claims Meta/webhook rows in chunks that fit the lease (batch x timeout never exceeds it)', async () => {
    const w = setup('webhook', 25);
    const limits: number[] = [];
    const claimDue = w.repos.outbox.claimDue;
    w.repos.outbox.claimDue = async (o) => {
      // Airtable (cancelled here: not configured) makes no per-row HTTP call; only Meta/webhook claims matter.
      if (!o.destinations.includes('airtable_sync')) limits.push(o.limit);
      return claimDue(o);
    };
    const { fn, calls } = mockFetch([() => json(200)]);
    const r = await run(w, webhookEnv(), fn, { limit: 25 });
    expect(r).toMatchObject({ claimed: 25, delivered: 25 });
    expect(calls).toHaveLength(25);
    expect(CLAIM_CHUNK * (REQUEST_TIMEOUT_MS + 2_000)).toBeLessThanOrEqual(120_000);
    expect(Math.max(...limits)).toBeLessThanOrEqual(CLAIM_CHUNK);
    expect(limits.reduce((a, b) => a + b, 0)).toBe(25);
  });

  it('a run whose claim was lost does not overwrite the newer outcome (logged as stale_claim)', async () => {
    const w = setup();
    // While the slow run is waiting on the receiver, its lease expires and another run re-claims and delivers.
    const { fn } = mockFetch([
      async () => {
        w.clock.now += 121_000;
        const other = await w.repos.outbox.claimDue({ now: w.clock.now, limit: 1, leaseMs: 120_000, destinations: ['webhook'] });
        await w.repos.outbox.markDelivered('ob1', { now: w.clock.now, statusCode: 200, claim: other[0]! });
        return json(500);
      },
    ]);
    const r = await run(w, webhookEnv(), fn);
    expect(r).toMatchObject({ claimed: 1, delivered: 0, retried: 0 });
    expect(w.outbox.get('ob1')).toMatchObject({ status: 'delivered', last_status_code: 200, attempts: 2 });
    expect(w.logs.some((l) => l.outcome === 'skipped' && l.error_code === 'stale_claim')).toBe(true);
  });

  it('meta_capi rows work through the processor (delivered)', async () => {
    const w = setup('meta_capi');
    const { fn, calls } = mockFetch([() => json(200)]);
    const r = await run(w, metaEnv(), fn);
    expect(r.delivered).toBe(1);
    expect(calls[0]!.url).toContain('/1234567890/events');
  });
});
