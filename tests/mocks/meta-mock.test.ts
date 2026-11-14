import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMetaMock } from './meta-mock';
import type { MetaMock, MetaRecordedRequest } from './meta-mock';

let mock: MetaMock;
beforeAll(async () => {
  mock = await startMetaMock({ port: 0 });
});
afterAll(async () => {
  await mock.stop();
});
beforeEach(async () => {
  await fetch(`${mock.url}/__reset`, { method: 'POST' });
});

const config = (body: unknown) =>
  fetch(`${mock.url}/__config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const requests = async (): Promise<MetaRecordedRequest[]> => (await (await fetch(`${mock.url}/__requests`)).json()) as MetaRecordedRequest[];
const send = (eventId = 'lead-test') =>
  fetch(`${mock.url}/v21.0/1234567890/events?access_token=EAAFAKE_TOKEN_VALUE`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: [{ event_name: 'Lead', event_time: 1700000000, event_id: eventId, action_source: 'website' }] }),
  });

describe('meta mock', () => {
  it('records the event, answers 200 and redacts the access token', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ events_received: 1 });
    const log = await requests();
    expect(log).toHaveLength(1);
    expect(log[0]!.query.access_token).toBe('[redacted]');
    expect(JSON.stringify(log)).not.toContain('EAAFAKE_TOKEN_VALUE');
    expect((log[0]!.body as { data: Array<{ event_id: string }> }).data[0]!.event_id).toBe('lead-test');
  });

  it('answers the configured status for the configured number of calls, then 200', async () => {
    await config({ status: 500, times: 2 });
    expect((await send()).status).toBe(500);
    expect((await send()).status).toBe(500);
    expect((await send()).status).toBe(200);
    expect((await requests()).map((r) => r.status)).toEqual([500, 500, 200]);
  });

  it('sequence is consumed one status per call', async () => {
    await config({ sequence: [400, 200] });
    expect((await send()).status).toBe(400);
    expect((await send()).status).toBe(200);
  });

  it('hang never answers', async () => {
    await config({ hang: true, hangMs: 5000 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    await expect(
      fetch(`${mock.url}/v21.0/1234567890/events`, { method: 'POST', body: '{}', signal: controller.signal }),
    ).rejects.toThrow();
    expect((await requests())[0]!.status).toBe(0);
  });

  it('records browser-pixel beacons on /tr and 404s unknown paths', async () => {
    const tr = await fetch(`${mock.url}/tr?id=1&ev=PageView`);
    expect(tr.status).toBe(200);
    const other = await fetch(`${mock.url}/nope`, { method: 'POST', body: '{}' });
    expect(other.status).toBe(404);
    const log = await requests();
    expect(log.map((r) => [r.path, r.status])).toEqual([
      ['/tr', 200],
      ['/nope', 404],
    ]);
  });

  it('/__reset clears requests and configuration; bad config is rejected', async () => {
    await config({ status: 500 });
    await send();
    await fetch(`${mock.url}/__reset`, { method: 'POST' });
    expect(await requests()).toHaveLength(0);
    expect((await send()).status).toBe(200);
    expect((await config({ status: 42 })).status).toBe(400);
  });
});
