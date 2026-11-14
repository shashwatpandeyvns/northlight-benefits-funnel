/** Optional Slack-compatible failure alert: off by default, PII-free, never affects delivery. */
import { describe, expect, it } from 'vitest';
import { alertConfigured, deadAlertText, pausedAlertText, sendSlackAlert } from '../../src/integrations/alert';
import type { Env } from '../../src/env';
import { processOutbox } from '../../src/outbox';
import { airtableEnv, baseEnv, createWorld, json, mockFetch, type FakeWorld } from './fake-repos';

const SLACK = 'https://hooks.slack.example/services/T000/B000/XXXX';
const hookEnv = (over: Partial<Env> = {}): Env =>
  baseEnv({ LEAD_WEBHOOK_URL: 'https://hooks.example.com/lead', LEAD_WEBHOOK_SECRET: 'whsec-test', ...over });

const deps = (w: FakeWorld, f: typeof fetch) => ({ repos: w.repos, fetch: f, now: () => w.clock.now, random: () => 0.5 });
const isSlack = (u: string) => u === SLACK;

function seed(n = 1) {
  const w = createWorld();
  for (let i = 1; i <= n; i++) {
    w.addLead(`lead${i}`);
    w.addOutbox({ id: `ob${i}`, lead_id: `lead${i}`, destination: 'webhook' });
  }
  return w;
}

describe('alert configuration', () => {
  it('is off unless SLACK_WEBHOOK_URL is a valid https (or localhost http) URL', () => {
    expect(alertConfigured(baseEnv())).toBe(false);
    expect(alertConfigured(baseEnv({ SLACK_WEBHOOK_URL: '  ' }))).toBe(false);
    expect(alertConfigured(baseEnv({ SLACK_WEBHOOK_URL: 'not a url' }))).toBe(false);
    expect(alertConfigured(baseEnv({ SLACK_WEBHOOK_URL: 'http://example.com/x' }))).toBe(false);
    expect(alertConfigured(baseEnv({ SLACK_WEBHOOK_URL: SLACK }))).toBe(true);
    expect(alertConfigured(baseEnv({ SLACK_WEBHOOK_URL: 'http://127.0.0.1:9999/x' }))).toBe(true);
  });

  it('message text carries only short code-like tokens', () => {
    expect(deadAlertText('webhook', 3, 'http_400')).toContain('3 outbox rows dead for webhook (error: http_400)');
    expect(deadAlertText('webhook', 1, 'jane@example.com says hi')).toContain('error: unknown');
    expect(pausedAlertText('airtable_sync', 'record_cap')).toContain('airtable_sync paused (reason: record_cap)');
  });

  it('never throws and returns false when the receiver is down or answers 500', async () => {
    const env = baseEnv({ SLACK_WEBHOOK_URL: SLACK });
    const boom = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(await sendSlackAlert(env, 'x', boom)).toBe(false);
    expect(await sendSlackAlert(env, 'x', mockFetch([() => json(500)]).fn)).toBe(false);
    expect(await sendSlackAlert(baseEnv(), 'x', boom)).toBe(false);
  });
});

describe('alerts from processOutbox', () => {
  it('sends nothing when SLACK_WEBHOOK_URL is unset', async () => {
    const w = seed();
    const { fn, calls } = mockFetch([() => json(400)]);
    await processOutbox(hookEnv(), { trigger: 'cron' }, deps(w, fn));
    expect(calls.filter((c) => isSlack(c.url))).toHaveLength(0);
  });

  it('sends ONE aggregated, PII-free message when rows go dead', async () => {
    const w = seed(3);
    const { fn, calls } = mockFetch([(r) => (isSlack(r.url) ? json(200) : json(400, { error: 'jane@example.com bad' }))]);
    await processOutbox(hookEnv({ SLACK_WEBHOOK_URL: SLACK }), { trigger: 'cron' }, deps(w, fn));
    const slack = calls.filter((c) => isSlack(c.url));
    expect(slack).toHaveLength(1);
    const text = (JSON.parse(slack[0]!.body) as { text: string }).text;
    expect(text).toContain('3 outbox rows dead for webhook');
    expect(text).toContain('http_400');
    expect(text).not.toMatch(/lead\d|ob\d|jane|@example|whsec/);
    expect(slack[0]!.headers['Content-Type']).toBe('application/json');
  });

  it('a failing alert receiver does not change delivery results', async () => {
    const w = seed();
    const { fn } = mockFetch([(r) => (isSlack(r.url) ? json(500) : json(400))]);
    const r = await processOutbox(hookEnv({ SLACK_WEBHOOK_URL: SLACK }), { trigger: 'cron' }, deps(w, fn));
    expect(r.dead).toBe(1);
    expect(w.outbox.get('ob1')!.status).toBe('dead');
  });

  it('does not alert for a retry or a delivery', async () => {
    const w = seed(2);
    let n = 0;
    const { fn, calls } = mockFetch([(r) => (isSlack(r.url) ? json(200) : json(n++ === 0 ? 500 : 200))]);
    await processOutbox(hookEnv({ SLACK_WEBHOOK_URL: SLACK }), { trigger: 'cron' }, deps(w, fn));
    expect(calls.filter((c) => isSlack(c.url))).toHaveLength(0);
  });

  it('alerts when Airtable pauses on the record cap', async () => {
    const w = createWorld();
    w.addLead('lead1');
    w.addOutbox({ id: 'ob1', lead_id: 'lead1', destination: 'airtable_sync' });
    await w.repos.destinationState.get('airtable_sync', w.clock.now);
    w.state.get('airtable_sync')!.records_synced = 950;
    const { fn, calls } = mockFetch([() => json(200, { records: [] })]);
    const env = airtableEnv({ SLACK_WEBHOOK_URL: SLACK });
    await processOutbox(env, { trigger: 'cron' }, deps(w, fn));
    const slack = calls.filter((c) => isSlack(c.url));
    expect(slack).toHaveLength(1);
    expect((JSON.parse(slack[0]!.body) as { text: string }).text).toContain('airtable_sync paused (reason: record_cap)');
    // Still paused on the next run: the alert is not repeated.
    await processOutbox(env, { trigger: 'cron' }, deps(w, fn));
    expect(calls.filter((c) => isSlack(c.url))).toHaveLength(1);
  });
});
