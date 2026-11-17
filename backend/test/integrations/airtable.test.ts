/** Airtable mirror against a mocked fetch only. Nothing here talks to airtable.com. */
import { readFileSync } from 'node:fs';
import { AIRTABLE_FIELDS } from '@funnel/shared';
import { describe, expect, it } from 'vitest';
import { processOutbox } from '../../src/outbox';
import {
  airtableEnv,
  airtableOk,
  createWorld,
  json,
  mockFetch,
  type FakeWorld,
  type Recorded,
} from '../outbox/fake-repos';

function seed(n: number): FakeWorld {
  const w = createWorld();
  for (let i = 1; i <= n; i++) {
    const id = `lead${String(i).padStart(2, '0')}`;
    w.addLead(id);
    w.addOutbox({ id: `ob-${id}`, lead_id: id, destination: 'airtable_sync' });
  }
  return w;
}
const go = (w: FakeWorld, f: typeof fetch, env = airtableEnv(), opts: { trigger?: 'cron' | 'manual' | 'inline'; leadId?: string } = {}) =>
  processOutbox(env, { trigger: opts.trigger ?? 'cron', ...(opts.leadId ? { leadId: opts.leadId } : {}) }, { repos: w.repos, fetch: f, now: () => w.clock.now, random: () => 0.5 });
const st = (w: FakeWorld) => w.state.get('airtable_sync')!;
const pausedLogs = (w: FakeWorld) => w.logs.filter((l) => l.outcome === 'paused');
const attemptsOf = (w: FakeWorld) => [...w.outbox.values()].map((r) => r.attempts);

describe('Airtable batching', () => {
  it('23 pending rows over three runs make exactly 3 requests of 10, 10 and 3', async () => {
    const w = seed(23);
    const { fn, calls } = mockFetch([airtableOk]);
    const sizes: number[] = [];
    for (let i = 0; i < 3; i++) {
      await go(w, fn);
      sizes.push(JSON.parse(calls[i]!.body).records.length);
    }
    expect(calls).toHaveLength(3);
    expect(sizes).toEqual([10, 10, 3]);
    expect([...w.outbox.values()].every((r) => r.status === 'delivered')).toBe(true);
    expect(st(w).calls_used).toBe(3);
    expect(st(w).records_synced).toBe(23);
    // A fourth run has nothing to do and sends nothing.
    await go(w, fn);
    expect(calls).toHaveLength(3);
  });

  it('request shape: PATCH upsert on lead_id, bearer token, record id stored in external_ref', async () => {
    const w = seed(2);
    const { fn, calls } = mockFetch([airtableOk]);
    await go(w, fn);
    const c = calls[0]!;
    expect(c.method).toBe('PATCH');
    expect(c.url).toBe('http://airtable.mock/v0/appTEST/Leads');
    expect(c.headers.Authorization).toBe('Bearer pat-test');
    const body = JSON.parse(c.body);
    expect(body.performUpsert).toEqual({ fieldsToMergeOn: ['lead_id'] });
    expect(w.outbox.get('ob-lead01')!.external_ref).toBe('reclead010');
  });

  it('body keys are a subset of AIRTABLE_FIELDS and no answer text leaks', async () => {
    const w = seed(3);
    w.leads.get('lead01')!.attorney_represented = 1;
    const { fn, calls } = mockFetch([airtableOk]);
    await go(w, fn);
    const body = JSON.parse(calls[0]!.body) as { records: Array<{ fields: Record<string, unknown> }> };
    for (const r of body.records) {
      expect(Object.keys(r.fields).every((k) => (AIRTABLE_FIELDS as readonly string[]).includes(k))).toBe(true);
    }
    expect(body.records[0]!.fields.attorney_flag).toBe(true);
    expect(calls[0]!.body).not.toContain('SECRET-ANSWER');
  });

  it('inline runs send only their own lead to Airtable', async () => {
    const w = seed(2);
    const { fn, calls } = mockFetch([airtableOk]);
    const r = await go(w, fn, airtableEnv(), { trigger: 'inline', leadId: 'lead01' });
    expect(r.claimed).toBe(1);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.body).records).toHaveLength(1);
    expect(attemptsOf(w)).toEqual([1, 0]);
  });

  it('erased lead rows are cancelled and not sent', async () => {
    const w = seed(3);
    w.leads.delete('lead02');
    const { fn, calls } = mockFetch([airtableOk]);
    const r = await go(w, fn);
    expect(r.cancelled).toBe(1);
    expect(JSON.parse(calls[0]!.body).records).toHaveLength(2);
    expect(w.outbox.get('ob-lead02')!.status).toBe('cancelled');
  });

  it('unconfigured Airtable cancels due rows without a request', async () => {
    const w = seed(2);
    const { fn, calls } = mockFetch([airtableOk]);
    const r = await go(w, fn, airtableEnv({ AIRTABLE_ENABLED: 'false' }));
    expect(calls).toHaveLength(0);
    expect(r.cancelled).toBe(2);
  });
});

describe('Airtable pause and quota rules', () => {
  it('paused state: zero requests, zero attempt changes, one paused log per run, rows counted deferred', async () => {
    const w = seed(5);
    await w.repos.destinationState.get('airtable_sync', w.clock.now);
    await w.repos.destinationState.pause('airtable_sync', { now: w.clock.now, until: w.clock.now + 60_000, reason: 'rate_limit' });
    const { fn, calls } = mockFetch([airtableOk]);
    const r = await go(w, fn);
    expect(calls).toHaveLength(0);
    expect(r).toMatchObject({ claimed: 0, deferred: 5 });
    expect(attemptsOf(w)).toEqual([0, 0, 0, 0, 0]);
    expect(pausedLogs(w)).toHaveLength(1);
    await go(w, fn);
    expect(pausedLogs(w)).toHaveLength(2);
    // After the pause elapses the next run sends.
    w.clock.now += 61_000;
    await go(w, fn);
    expect(calls).toHaveLength(1);
  });

  it('429 leaves attempts unchanged, pauses rate_limit 60 s, no retry in the same run', async () => {
    const w = seed(4);
    const { fn, calls } = mockFetch([() => json(429, { error: { type: 'TOO_MANY_REQUESTS' } })]);
    const r = await go(w, fn);
    expect(calls).toHaveLength(1);
    expect(r.deferred).toBe(4);
    expect(attemptsOf(w)).toEqual([0, 0, 0, 0]);
    expect([...w.outbox.values()].every((x) => x.status === 'pending' && x.next_attempt_at === w.clock.now + 60_000)).toBe(true);
    expect(st(w)).toMatchObject({ pause_reason: 'rate_limit', paused_until: w.clock.now + 60_000, consecutive_429: 1 });
  });

  it('third consecutive 429 pauses until the next UTC month', async () => {
    const w = seed(2);
    const { fn, calls } = mockFetch([() => json(429)]);
    for (let i = 0; i < 3; i++) {
      await go(w, fn);
      w.clock.now += 61_000;
    }
    expect(calls).toHaveLength(3);
    const dec1 = Date.UTC(2026, 11, 1);
    expect(st(w)).toMatchObject({ pause_reason: 'monthly_quota', paused_until: dec1 });
    expect(attemptsOf(w)).toEqual([0, 0]);
    w.clock.now += 61_000;
    await go(w, fn);
    expect(calls).toHaveLength(3);
  });

  it('a 429 naming the monthly limit pauses until the next month at once', async () => {
    const w = seed(2);
    const { fn } = mockFetch([() => json(429, { error: { type: 'PUBLIC_API_BILLING_LIMIT_EXCEEDED', message: 'monthly API call limit' } })]);
    await go(w, fn);
    expect(st(w)).toMatchObject({ pause_reason: 'monthly_quota', paused_until: Date.UTC(2026, 11, 1) });
  });

  it('budget reached mid-month pauses to the 1st of next month, then resumes after rollover', async () => {
    const w = seed(3);
    await w.repos.destinationState.get('airtable_sync', w.clock.now);
    st(w).calls_used = 900;
    const { fn, calls } = mockFetch([airtableOk]);
    const r = await go(w, fn);
    expect(calls).toHaveLength(0);
    expect(r.deferred).toBe(3);
    expect(st(w)).toMatchObject({ pause_reason: 'monthly_quota', paused_until: Date.UTC(2026, 11, 1) });
    expect(attemptsOf(w)).toEqual([0, 0, 0]);
    // Still paused late in the month.
    w.clock.now = Date.UTC(2026, 10, 30, 23, 59);
    await go(w, fn);
    expect(calls).toHaveLength(0);
    // First run in December: counter reset, pause cleared, sync proceeds.
    w.clock.now = Date.UTC(2026, 11, 1, 0, 0, 0, 0);
    await go(w, fn);
    expect(calls).toHaveLength(1);
    expect(st(w).calls_used).toBe(1);
    expect([...w.outbox.values()].every((x) => x.status === 'delivered')).toBe(true);
  });

  it('record cap pauses without an end time and sends nothing', async () => {
    const w = seed(3);
    await w.repos.destinationState.get('airtable_sync', w.clock.now);
    st(w).records_synced = 950;
    const { fn, calls } = mockFetch([airtableOk]);
    await go(w, fn);
    expect(calls).toHaveLength(0);
    expect(st(w)).toMatchObject({ pause_reason: 'record_cap', paused_until: null });
    w.clock.now += 40 * 24 * 3600 * 1000; // a month later: still paused until an operator resumes
    await go(w, fn);
    expect(calls).toHaveLength(0);
    await w.repos.destinationState.resume('airtable_sync', w.clock.now);
    st(w).records_synced = 0;
    await go(w, fn);
    expect(calls).toHaveLength(1);
  });

  it('batch size is trimmed so the record cap is not exceeded', async () => {
    const w = seed(10);
    await w.repos.destinationState.get('airtable_sync', w.clock.now);
    st(w).records_synced = 946;
    const { fn, calls } = mockFetch([airtableOk]);
    await go(w, fn);
    expect(JSON.parse(calls[0]!.body).records).toHaveLength(4);
  });

  it('recordCallStarted happens before the request', async () => {
    const w = seed(1);
    let usedDuringRequest = -1;
    const { fn } = mockFetch([
      (req: Recorded) => {
        usedDuringRequest = st(w).calls_used;
        return airtableOk(req);
      },
    ]);
    await go(w, fn);
    expect(usedDuringRequest).toBe(1);
  });
});

describe('Airtable failure classes', () => {
  it('5xx retries with backoff and consumes attempts', async () => {
    const w = seed(2);
    const { fn, calls } = mockFetch([() => json(503)]);
    const r = await go(w, fn);
    expect(calls).toHaveLength(1);
    expect(r.retried).toBe(2);
    expect(attemptsOf(w)).toEqual([1, 1]);
    expect(w.outbox.get('ob-lead01')!.next_attempt_at).toBe(w.clock.now + 30_000);
  });

  it('network error and timeout retry', async () => {
    const w = seed(1);
    await go(w, (() => Promise.reject(new TypeError('x'))) as unknown as typeof fetch);
    expect(w.outbox.get('ob-lead01')).toMatchObject({ status: 'pending', last_error: 'network_error' });
  });

  it.each([401, 403, 404, 422])('%i marks the whole batch dead with one error log', async (status) => {
    const w = seed(3);
    const { fn } = mockFetch([() => json(status, { error: { message: 'lead01@example.com +15550100101' } })]);
    const r = await go(w, fn);
    expect(r.dead).toBe(3);
    expect([...w.outbox.values()].every((x) => x.status === 'dead')).toBe(true);
    expect(w.logs.filter((l) => l.outcome === 'error')).toHaveLength(1);
    const stored = JSON.stringify([...w.outbox.values()].map((x) => x.last_error)) + JSON.stringify(w.logs);
    expect(stored).not.toMatch(/example\.com|5550100101/);
  });

  it('exhausted attempts on a retryable error go dead', async () => {
    const w = seed(1);
    w.outbox.get('ob-lead01')!.attempts = 9;
    w.outbox.get('ob-lead01')!.max_attempts = 10;
    const { fn } = mockFetch([() => json(500)]);
    await go(w, fn);
    expect(w.outbox.get('ob-lead01')!.status).toBe('dead');
  });
});

describe('Airtable privacy guard', () => {
  it('the airtable module and processor never reference lead_answers', () => {
    // Vitest runs with cwd = backend/.
    for (const f of ['src/integrations/airtable.ts', 'src/integrations/common.ts']) {
      const src = String(readFileSync(f))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(src).not.toMatch(/lead_answers|\.answers|getLeadDetail/);
    }
  });

  it('the airtable branch loads getAirtableViews only', async () => {
    const w = seed(2);
    const touched: string[] = [];
    for (const k of ['getMetaView', 'getLeadDetail', 'listLeads'] as const) {
      const orig = w.repos.leadReads[k] as (...a: unknown[]) => Promise<unknown>;
      (w.repos.leadReads as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => {
        touched.push(k);
        return orig(...a);
      };
    }
    const { fn } = mockFetch([airtableOk]);
    await go(w, fn);
    expect(touched).toEqual([]);
  });
});
