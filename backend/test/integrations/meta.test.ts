import { META_EVENT_KEYS, META_TOP_LEVEL_KEYS, META_USER_DATA_KEYS, type MetaSafeInput } from '@funnel/shared';
import { describe, expect, it } from 'vitest';
import { buildMetaLeadEvent, payloadKeysAllowed } from '../../src/integrations/meta';
import { processOutbox } from '../../src/outbox';
import { baseEnv, createWorld, json, metaEnv, mockFetch } from '../outbox/fake-repos';

function rnd(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}
const maybe = (r: () => number, v: string) => (r() < 0.5 ? v : r() < 0.5 ? null : undefined);

describe('buildMetaLeadEvent', () => {
  it('uses only allowlisted keys for randomized inputs', () => {
    const r = rnd(42);
    for (let i = 0; i < 300; i++) {
      const input: MetaSafeInput = {
        eventId: `lead-${Math.floor(r() * 1e9)}`,
        eventTimeSec: Math.floor(1.7e9 + r() * 1e7),
        origin: r() < 0.5 ? 'https://example.workers.dev' : 'https://example.workers.dev/',
        userAgent: r() < 0.2 ? '' : `UA/${r()}`,
        fbp: maybe(r, `fb.1.${r()}`),
        fbc: maybe(r, `fb.1.${r()}.abc`),
        ip: maybe(r, '203.0.113.9'),
      };
      const p = buildMetaLeadEvent(input, r() < 0.5 ? 'TEST123' : undefined);
      expect(Object.keys(p).every((k) => (META_TOP_LEVEL_KEYS as readonly string[]).includes(k))).toBe(true);
      const ev = p.data[0];
      expect(Object.keys(ev).every((k) => (META_EVENT_KEYS as readonly string[]).includes(k))).toBe(true);
      expect(Object.keys(ev.user_data).every((k) => (META_USER_DATA_KEYS as readonly string[]).includes(k))).toBe(true);
      expect(ev.event_source_url).toBe('https://example.workers.dev/');
      expect(ev.event_name).toBe('Lead');
      expect(payloadKeysAllowed(p)).toBe(true);
    }
  });

  it('rejects payloads with a forbidden key', () => {
    const p = buildMetaLeadEvent({ eventId: 'e', eventTimeSec: 1, origin: 'https://a.example', userAgent: 'u' });
    (p.data[0].user_data as Record<string, string>).em = 'hash';
    expect(payloadKeysAllowed(p)).toBe(false);
  });
});

describe('meta_capi through processOutbox (local mock only)', () => {
  it('META_ENABLED=false makes zero requests and cancels the row', async () => {
    const w = createWorld();
    w.addLead('l1');
    w.addOutbox({ id: 'm1', lead_id: 'l1', destination: 'meta_capi' });
    const { fn, calls } = mockFetch([() => json(200)]);
    const env = metaEnv({ META_ENABLED: 'false' });
    const r = await processOutbox(env, { trigger: 'cron' }, { repos: w.repos, fetch: fn, now: () => w.clock.now });
    expect(calls).toHaveLength(0);
    expect(r.cancelled).toBe(1);
    expect(w.outbox.get('m1')!.status).toBe('cancelled');
  });

  it('missing pixel id or token also cancels', async () => {
    const w = createWorld();
    w.addLead('l1');
    w.addOutbox({ id: 'm1', lead_id: 'l1', destination: 'meta_capi' });
    const { fn, calls } = mockFetch([() => json(200)]);
    const env = baseEnv({ META_ENABLED: 'true' });
    await processOutbox(env, { trigger: 'cron' }, { repos: w.repos, fetch: fn, now: () => w.clock.now });
    expect(calls).toHaveLength(0);
    expect(w.outbox.get('m1')!.status).toBe('cancelled');
  });

  it('500 then 200: one delivered row, two logs, same event_id and event_time on retry', async () => {
    const w = createWorld();
    w.addLead('l1');
    w.addOutbox({ id: 'm1', lead_id: 'l1', destination: 'meta_capi', event_id: 'lead-key-1' });
    const { fn, calls } = mockFetch([() => json(500), () => json(200)]);
    const env = metaEnv({ META_TEST_EVENT_CODE: 'TEST99' });
    const d = { repos: w.repos, fetch: fn, now: () => w.clock.now, random: () => 0.5 };
    await processOutbox(env, { trigger: 'cron' }, d);
    w.clock.now += 40_000; // clock moves; event_time must not
    await processOutbox(env, { trigger: 'cron' }, d);
    expect(w.outbox.get('m1')!.status).toBe('delivered');
    expect([...w.outbox.values()].filter((r) => r.status === 'delivered')).toHaveLength(1);
    expect(w.logs.filter((l) => l.kind === 'delivery')).toHaveLength(2);
    const [a, b] = calls.map((c) => JSON.parse(c.body));
    expect(a.data[0].event_id).toBe('lead-key-1');
    expect(b.data[0].event_id).toBe(a.data[0].event_id);
    expect(b.data[0].event_time).toBe(a.data[0].event_time);
    expect(b.test_event_code).toBe('TEST99');
    expect(calls[0]!.url).toBe('http://meta.mock/v21.0/1234567890/events');
    expect(payloadKeysAllowed(a)).toBe(true);
    // No contact data in the request.
    expect(calls[0]!.body).not.toMatch(/@example\.com|5550100|Person|SECRET|first_name|"em"/);
  });

  it('classification: 400/401/403 dead immediately, 429 retryable', async () => {
    for (const [status, expected] of [
      [400, 'dead'],
      [401, 'dead'],
      [403, 'dead'],
      [429, 'pending'],
      [503, 'pending'],
    ] as const) {
      const w = createWorld();
      w.addLead('l1');
      w.addOutbox({ id: 'm1', lead_id: 'l1', destination: 'meta_capi' });
      const { fn } = mockFetch([() => json(status)]);
      await processOutbox(metaEnv(), { trigger: 'cron' }, { repos: w.repos, fetch: fn, now: () => w.clock.now });
      expect(w.outbox.get('m1')!.status, String(status)).toBe(expected);
    }
  });

  it('IP is sent only when META_SEND_IP=true', async () => {
    for (const flag of ['true', 'false']) {
      const w = createWorld();
      w.addLead('l1');
      w.addOutbox({ id: 'm1', lead_id: 'l1', destination: 'meta_capi' });
      const { fn, calls } = mockFetch([() => json(200)]);
      await processOutbox(metaEnv({ META_SEND_IP: flag }), { trigger: 'cron' }, { repos: w.repos, fetch: fn, now: () => w.clock.now });
      const ud = JSON.parse(calls[0]!.body).data[0].user_data;
      expect('client_ip_address' in ud).toBe(flag === 'true');
    }
  });

  it('never reads lead contact data or answers: only getMetaView is called', async () => {
    const w = createWorld();
    w.addLead('l1');
    w.addOutbox({ id: 'm1', lead_id: 'l1', destination: 'meta_capi' });
    const touched: string[] = [];
    for (const k of ['getAirtableViews', 'getLeadDetail', 'listLeads'] as const) {
      const orig = w.repos.leadReads[k] as (...a: unknown[]) => Promise<unknown>;
      (w.repos.leadReads as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => {
        touched.push(k);
        return orig(...a);
      };
    }
    const { fn } = mockFetch([() => json(200)]);
    await processOutbox(metaEnv(), { trigger: 'cron' }, { repos: w.repos, fetch: fn, now: () => w.clock.now });
    expect(touched).toEqual([]);
  });
});
