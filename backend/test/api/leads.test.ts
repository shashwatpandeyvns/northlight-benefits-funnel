/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers read untyped JSON and D1 rows */
import { currentConsent } from '@funnel/shared';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attorneyYesBody, clearAll, countAll, miniApp, newKey, send, testEnv, totalRows, validBody } from './fixtures';

beforeEach(clearAll);

function failingDb(message = 'injected failure'): D1Database {
  return new Proxy(env.DB, {
    get(target, prop) {
      if (prop === 'batch') {
        return async () => {
          throw new Error(message);
        };
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as D1Database;
}

describe('POST /api/leads', () => {
  it('TC-L1 stores a valid submission', async () => {
    const e = testEnv({ LEAD_WEBHOOK_URL: 'https://hooks.example.com/x', LEAD_WEBHOOK_SECRET: 's' });
    const body = validBody();
    const key = newKey();
    const run = vi.fn(async () => ({}) as never);
    const { res, json } = await send('/api/leads', { body, key, env: e, app: miniApp({ processOutbox: run }) });
    expect(res.status).toBe(200);
    expect(json).toMatchObject({ ok: true, result: 'accepted', event_id: `lead-${key}` });
    expect(typeof json.request_id).toBe('string');
    const c = await countAll();
    expect(c.leads).toBe(1);
    expect(c.attribution).toBe(1);
    expect(c.lead_answers).toBe(body.answers.length + 1);
    expect(c.consents).toBe(1);
    expect(c.outbox).toBe(1);
    const lead = (await env.DB.prepare('SELECT * FROM leads').first<any>())!;
    expect(lead).toMatchObject({
      email: 'ada@example.com',
      phone_e164: '+15550100100',
      first_name: 'Ada',
      qualification_status: 'unknown',
      attorney_represented: 0,
      spam_check: 'disabled',
    });
    expect(lead.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(lead.dedupe_key).toMatch(/^[0-9a-f]{64}$/);
    const start = await env.DB.prepare("SELECT * FROM lead_answers WHERE question_key='start_age_gate'").first<any>();
    expect(start).toMatchObject({ step_index: 0, answer_value: 'yes' });
    const first = await env.DB.prepare("SELECT step_index FROM lead_answers WHERE question_key='receiving_ben'").first<any>();
    expect(first.step_index).toBe(1);
    const consent = (await env.DB.prepare('SELECT * FROM consents').first<any>())!;
    expect(consent).toMatchObject({
      consent_type: 'contact_tcpa',
      text_version: currentConsent('contact_tcpa').version,
      ip_address: '203.0.113.9',
      granted: 1,
    });
    expect(consent.consent_text).toBe(currentConsent('contact_tcpa').text);
    const ob = (await env.DB.prepare('SELECT * FROM outbox').first<any>())!;
    expect(ob).toMatchObject({ destination: 'webhook', event_type: 'lead.created', event_id: `lead-${key}` });
    expect(ob.dedupe_key).toBe(`webhook:lead.created:${lead.id}`);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('creates outbox rows only for fully configured destinations and triggers the inline run', async () => {
    const e = testEnv({
      AIRTABLE_ENABLED: 'true',
      AIRTABLE_BASE_ID: 'appX',
      AIRTABLE_TOKEN: 't',
      META_ENABLED: 'true',
      META_PIXEL_ID: '1',
      META_CAPI_TOKEN: 't',
      LEAD_WEBHOOK_URL: 'https://hooks.example.com/x',
    });
    const run = vi.fn(async () => ({}) as never);
    const app = miniApp({ processOutbox: run });
    expect((await send('/api/leads', { body: validBody(), env: e, app })).res.status).toBe(200);
    const rows = (await env.DB.prepare('SELECT destination FROM outbox ORDER BY destination').all<any>()).results.map((r) => r.destination);
    expect(rows).toEqual(['airtable_sync', 'meta_capi', 'webhook']);
    expect(run.mock.calls[0]).toMatchObject([expect.anything(), { trigger: 'inline', leadId: expect.any(String) }]);

    await clearAll();
    await send('/api/leads', { body: validBody(), env: testEnv({ AIRTABLE_ENABLED: 'true', META_ENABLED: 'true' }), app });
    expect((await countAll()).outbox).toBe(0);
  });

  it('TC-L2 same key and body three times (incl. concurrently) gives one lead and identical 200s', async () => {
    const key = newKey();
    const body = validBody();
    const sent = await Promise.all([1, 2, 3].map(() => send('/api/leads', { body, key })));
    const again = await send('/api/leads', { body, key });
    for (const s of [...sent, again]) {
      expect(s.res.status, s.text).toBe(200);
      expect(s.json.event_id).toBe(`lead-${key}`);
    }
    expect((await countAll()).leads).toBe(1);
  });

  it('TC-L2 a replay with a different submitted_at is still a replay', async () => {
    const key = newKey();
    const b = validBody();
    b.client.submitted_at = '2026-11-14T10:05:00.000Z';
    expect((await send('/api/leads', { body: validBody(), key })).res.status).toBe(200);
    expect((await send('/api/leads', { body: b, key })).res.status).toBe(200);
    expect((await countAll()).leads).toBe(1);
  });

  it('TC-L3 same key with a different body is 409 and changes nothing', async () => {
    const key = newKey();
    await send('/api/leads', { body: validBody(), key });
    const before = await countAll();
    const other = validBody();
    other.contact.first_name = 'Grace';
    const { res, json } = await send('/api/leads', { body: other, key });
    expect(res.status).toBe(409);
    expect(json.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await countAll()).toEqual(before);
  });

  it('TC-L4 same contact in another format under a new key is a counted duplicate', async () => {
    await send('/api/leads', { body: validBody() });
    const before = await countAll();
    const b = validBody();
    b.contact.email = 'ADA@example.COM';
    b.contact.phone = '+1 555-010-0100';
    const { res } = await send('/api/leads', { body: b });
    expect(res.status).toBe(200);
    expect(await countAll()).toEqual(before);
    const lead = await env.DB.prepare('SELECT duplicate_count FROM leads').first<any>();
    expect(lead.duplicate_count).toBe(1);
  });

  it('TC-L5 missing or false consent is 422 CONSENT_REQUIRED with zero rows', async () => {
    const none = validBody();
    none.consents = [];
    const denied = validBody();
    denied.consents = [{ ...denied.consents[0]!, granted: false }];
    for (const body of [none, denied]) {
      const { res, json } = await send('/api/leads', { body });
      expect(res.status).toBe(422);
      expect(json.error.code).toBe('CONSENT_REQUIRED');
    }
    expect(totalRows(await countAll())).toBe(0);
  });

  it('TC-L6 unknown question, bad value, extra field and incomplete path are 422 with zero rows', async () => {
    const unknownQ: any = validBody();
    unknownQ.answers[1] = { question_id: 'not_a_question', value: 'x' };
    const badValue: any = validBody();
    badValue.answers[0].value = 'zzz';
    const extra: any = { ...validBody(), surprise: 1 };
    const shortPath: any = validBody();
    shortPath.answers = shortPath.answers.slice(0, 4);
    for (const body of [unknownQ, badValue, extra, shortPath]) {
      const { res, json } = await send('/api/leads', { body });
      expect(res.status, JSON.stringify(json)).toBe(422);
      expect(json.error.code).toBe('VALIDATION_FAILED');
    }
    expect(totalRows(await countAll())).toBe(0);
  });

  it('rejects phone 25550100100 with fields["contact.phone"]', async () => {
    const b = validBody();
    b.contact.phone = '25550100100';
    const { res, json } = await send('/api/leads', { body: b });
    expect(res.status).toBe(422);
    expect(json.error.fields['contact.phone']).toBeTruthy();
    expect(JSON.stringify(json)).not.toContain('25550100100');
  });

  it('TC-L7 honeypot and too-fast submissions are 403 with zero rows', async () => {
    const hp = validBody();
    hp.hp = 'http://spam.example.com';
    const fast = validBody();
    fast.client.submitted_at = '2026-11-14T10:00:00.400Z';
    for (const body of [hp, fast]) {
      const { res, json } = await send('/api/leads', { body });
      expect(res.status).toBe(403);
      expect(json.error.code).toBe('BOT_CHECK_FAILED');
    }
    expect(totalRows(await countAll())).toBe(0);
  });

  describe('Turnstile', () => {
    const e = () => testEnv({ TURNSTILE_SECRET: 'secret' });
    const withToken = () => ({ ...validBody(), turnstile_token: 'tok' });

    it('TC-L8 verifier timeout or failure stores the lead as unverified', async () => {
      const hang = vi.fn(
        (_u: unknown, init?: RequestInit) =>
          new Promise<Response>((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted')))),
      );
      const timedOut = await send('/api/leads', { body: withToken(), env: e(), app: miniApp({ fetch: hang as never }) });
      expect(timedOut.res.status).toBe(200);
      expect((await env.DB.prepare('SELECT spam_check FROM leads').first<any>()).spam_check).toBe('unverified');

      await clearAll();
      const broken = miniApp({ fetch: (async () => new Response('x', { status: 500 })) as never });
      expect((await send('/api/leads', { body: withToken(), env: e(), app: broken })).res.status).toBe(200);
      expect((await env.DB.prepare('SELECT spam_check FROM leads').first<any>()).spam_check).toBe('unverified');
    }, 15_000);

    it('TC-L9 an explicit rejection or a missing token is 403 with zero rows', async () => {
      const reject = miniApp({ fetch: (async () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] })) as never });
      expect((await send('/api/leads', { body: withToken(), env: e(), app: reject })).res.status).toBe(403);
      expect((await send('/api/leads', { body: validBody(), env: e(), app: reject })).res.status).toBe(403);
      expect(totalRows(await countAll())).toBe(0);
    });

    it('a passing token is stored as passed and only secret and token are sent', async () => {
      const f = vi.fn(async (...args: [unknown, RequestInit?]) => (void args, Response.json({ success: true })));
      const app = miniApp({ fetch: f as never });
      expect((await send('/api/leads', { body: withToken(), env: e(), app })).res.status).toBe(200);
      expect((await env.DB.prepare('SELECT spam_check FROM leads').first<any>()).spam_check).toBe('passed');
      expect(String(f.mock.calls[0]![1]!.body)).toBe('secret=secret&response=tok');
    });
  });

  it('TC-L10 an injected D1 batch failure is 503, rolls back, and never triggers the outbox', async () => {
    const run = vi.fn();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { res, json } = await send('/api/leads', {
      body: validBody(),
      env: testEnv({ DB: failingDb() }),
      app: miniApp({ processOutbox: run }),
    });
    vi.unstubAllGlobals();
    expect(res.status).toBe(503);
    expect(json.error.code).toBe('STORAGE_UNAVAILABLE');
    expect(totalRows(await countAll())).toBe(0);
    expect(run).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('TC-L11 a throwing or hanging processOutbox does not change the response', async () => {
    const key = 'a1b2c3d4-0000-4000-8000-000000000001';
    const ok = await send('/api/leads', { body: validBody(), key, app: miniApp({ processOutbox: async () => ({}) as never }) });
    await clearAll();
    const throwing = await send('/api/leads', {
      body: validBody(),
      key,
      app: miniApp({
        processOutbox: async () => {
          throw new Error('boom');
        },
      }),
    });
    await clearAll();
    // A promise that never settles would hang waitOnExecutionContext, so use a bare ExecutionContext stub.
    const hangingApp = miniApp({ processOutbox: () => new Promise(() => undefined) });
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;
    const res = await hangingApp.request(
      '/api/leads',
      { method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(validBody()) },
      testEnv(),
      ctx,
    );
    const hangText = await res.text();
    const strip = (s: string) => s.replace(/"request_id":"[^"]+"/, '');
    expect(throwing.res.status).toBe(200);
    expect(res.status).toBe(200);
    expect(strip(throwing.text)).toBe(strip(ok.text));
    expect(strip(hangText)).toBe(strip(ok.text));
    expect(ctx.waitUntil).toHaveBeenCalledOnce();
    expect((await countAll()).leads).toBe(1);
  });

  it('TC-L12 attorney = yes is stored, flagged and accepted with the same 200', async () => {
    const yes = await send('/api/leads', { body: attorneyYesBody() });
    expect(yes.res.status, yes.text).toBe(200);
    const lead = await env.DB.prepare('SELECT attorney_represented, qualification_status FROM leads').first<any>();
    expect(lead).toEqual({ attorney_represented: 1, qualification_status: 'unknown' });
    const answers = (await env.DB.prepare("SELECT question_key FROM lead_answers WHERE question_key IN ('attorney','attorneyfirm')").all<any>()).results;
    expect(answers).toHaveLength(2);
    await clearAll();
    const no = await send('/api/leads', { body: validBody() });
    expect(Object.keys(no.json)).toEqual(Object.keys(yes.json));
  });

  it('TC-L13 oversize body is 413, wrong content type 415, invalid JSON 400', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(17 * 1024) });
    expect((await send('/api/leads', { rawBody: big })).res.status).toBe(413);
    expect((await send('/api/leads', { rawBody: '{}', headers: { 'content-type': 'text/plain' } })).res.status).toBe(415);
    const bad = await send('/api/leads', { rawBody: '{nope' });
    expect(bad.res.status).toBe(400);
    expect(bad.json.error.code).toBe('INVALID_JSON');
    expect((await send('/api/leads', { body: validBody(), key: null })).res.status).toBe(400);
    expect((await send('/api/leads', { body: validBody(), key: 'not-a-uuid' })).res.status).toBe(400);
    expect(totalRows(await countAll())).toBe(0);
  });

  it('TC-L14 exceeding the rate limit is 429 with Retry-After', async () => {
    const e = testEnv({ RATE_LIMIT_MAX: '2' });
    for (let i = 0; i < 2; i++) {
      const b = validBody();
      b.contact.email = `p${i}@example.com`;
      expect((await send('/api/leads', { body: b, env: e })).res.status).toBe(200);
    }
    const b = validBody();
    b.contact.email = 'p9@example.com';
    const { res, json } = await send('/api/leads', { body: b, env: e });
    expect(res.status).toBe(429);
    expect(json.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await countAll()).leads).toBe(2);
    expect((await send('/api/leads', { body: b, env: e, headers: { 'CF-Connecting-IP': '203.0.113.50' } })).res.status).toBe(200);
  });

  it('TC-L15 new and duplicate responses are byte-identical apart from request_id', async () => {
    const key = newKey();
    const a = await send('/api/leads', { body: validBody(), key });
    const b = validBody();
    b.contact.email = 'ADA@example.com';
    const dupe = await send('/api/leads', { body: validBody(), key });
    expect(dupe.res.status).toBe(200);
    const norm = (s: string) => s.replace(/"request_id":"[^"]+"/, '');
    expect(norm(dupe.text)).toBe(norm(a.text));
    // a duplicate under a new key differs only in event_id as well
    const dupe2 = await send('/api/leads', { body: b });
    const norm2 = (s: string) => norm(s).replace(/"event_id":"[^"]+"/, '');
    expect(norm2(dupe2.text)).toBe(norm2(a.text));
  });

  it('missing DEDUPE_PEPPER is a generic 500', async () => {
    const { res, json } = await send('/api/leads', { body: validBody(), env: testEnv({ DEDUPE_PEPPER: undefined }) });
    expect(res.status).toBe(500);
    expect(json.error.code).toBe('INTERNAL');
    expect(totalRows(await countAll())).toBe(0);
  });

  it('logs and error responses never contain answers, names, email or phone', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const leaky = miniApp({
      processOutbox: async () => {
        throw new Error('x ada@example.com');
      },
    });
    const bad = validBody();
    bad.contact.phone = '25550100100';
    const missing = validBody();
    missing.consents = [];
    const bodies: string[] = [];
    bodies.push((await send('/api/leads', { body: validBody(), env: testEnv({ DB: failingDb('failure for ada@example.com +15550100100') }), app: leaky })).text);
    bodies.push((await send('/api/leads', { body: bad })).text);
    bodies.push((await send('/api/leads', { body: missing })).text);
    await send('/api/leads', { body: validBody(), app: leaky });
    const logged = spies.flatMap((s) => s.mock.calls.map((c) => JSON.stringify(c))).join('\n');
    const calls = spies.reduce((n, s) => n + s.mock.calls.length, 0);
    spies.forEach((s) => s.mockRestore());
    expect(calls).toBeGreaterThan(0); // the failure paths do log something
    const haystack = logged + bodies.join('\n');
    for (const secret of ['ada@example.com', 'Ada', 'Example', '5550100100', 'gt_20_hours', 'receiving_ben', 'married', '55_63']) {
      expect(haystack, secret).not.toContain(secret);
    }
  });
});
