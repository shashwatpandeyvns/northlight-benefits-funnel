/**
 * Harness smoke: only needs the skeleton Worker (`/api/health`, static assets) and the two mocks.
 * Contract item: IMPLEMENTATION_WAVES section 4 WP-D part 1 item 2 (webServer harness).
 */
import { expect, test } from '@playwright/test';
import { MOCKS, resetMocks } from './support/funnel';

test.describe('harness smoke', () => {
  test('Worker serves /api/health and the SPA shell', async ({ request }) => {
    const health = await request.get('/api/health');
    expect(health.status()).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true });
    expect(health.headers()['x-request-id']).toBeTruthy();

    const spa = await request.get('/');
    expect(spa.status()).toBe(200);
    expect(spa.headers()['content-type']).toContain('text/html');
  });

  test('both mocks answer on their control endpoints and reset cleanly', async ({ request }) => {
    await resetMocks(request);
    for (const base of [MOCKS.airtable, MOCKS.meta]) {
      const res = await request.get(`${base}/__requests`);
      expect(res.status()).toBe(200);
      expect(await res.json()).toEqual([]);
    }
  });
});
