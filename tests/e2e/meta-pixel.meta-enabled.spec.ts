/**
 * Meta Pixel + CAPI with Meta ENABLED (runs only in the `meta-enabled` project, Worker on :8790, Meta mock :8788).
 * Contract: GET /api/config meta.enabled; autoConfig off; PageView once; Lead once with eventID = event_id from the 200
 * response; no other events; no answers or contact data in any Meta-bound request.
 * ASSUMPTION: the frontend loads Meta's standard snippet, so calls land in `window.fbq.queue` (or `callMethod`).
 * Meta's real script is never loaded: connect.facebook.net is stubbed locally.
 */
import { expect, test } from '@playwright/test';
import { eventIdFromIdempotencyKey } from '@funnel/shared';
import { captureLeadRequests, fullSubmit, mockRequests, reachContact, resetMocks, uniqueContact } from './support/funnel';
import { happyWalk } from './support/paths';

const FBEVENTS_STUB = `
(function () {
  var calls = (window.__fbqCalls = window.__fbqCalls || []);
  var fbq = window.fbq;
  function record(args) { calls.push(Array.prototype.slice.call(args)); }
  if (fbq && fbq.queue) { for (var i = 0; i < fbq.queue.length; i++) record(fbq.queue[i]); fbq.queue.length = 0; }
  var real = function () { record(arguments); };
  real.queue = []; real.loaded = true; real.version = 'stub';
  window.fbq = real; window._fbq = real;
})();`;

test.beforeEach(async ({ page, request }) => {
  await resetMocks(request);
  const blocked: string[] = [];
  await page.route(/connect\.facebook\.net|facebook\.com\/tr/, async (route) => {
    const url = route.request().url();
    if (url.includes('fbevents.js')) await route.fulfill({ status: 200, contentType: 'application/javascript', body: FBEVENTS_STUB });
    else {
      blocked.push(url);
      await route.fulfill({ status: 204, body: '' });
    }
  });
});

test('config reports Meta enabled', async ({ request }) => {
  const res = await request.get('/api/config');
  expect((await res.json()).meta?.enabled).toBe(true);
});

test('PageView once, Lead once with the server event id, nothing else', async ({ page, request }) => {
  const contact = uniqueContact();
  const leads = captureLeadRequests(page);
  await fullSubmit(page, happyWalk(), contact);
  await expect(page.getByTestId('result')).toBeVisible();

  const calls = (await page.evaluate(() => (window as unknown as { __fbqCalls?: unknown[][] }).__fbqCalls ?? [])) as unknown[][];
  const tracked = calls.filter((c) => c[0] === 'track' || c[0] === 'trackCustom');
  expect(tracked.filter((c) => c[1] === 'PageView')).toHaveLength(1);
  const lead = tracked.filter((c) => c[1] === 'Lead');
  expect(lead).toHaveLength(1);
  expect(tracked).toHaveLength(2);
  expect(calls.some((c) => c[0] === 'set' && c[1] === 'autoConfig' && c[2] === false)).toBe(true);

  const key = leads[0]!.headers['idempotency-key']!;
  const eventId = (lead[0]![3] as { eventID?: string } | undefined)?.eventID;
  expect(eventId).toBe(eventIdFromIdempotencyKey(key));
  // No custom data on the browser Lead event.
  expect(lead[0]![2] ?? {}).toEqual({});

  // Nothing in any browser call contains answers or contact data.
  const dump = JSON.stringify(calls);
  for (const secret of [contact.email, contact.phone, contact.firstName, contact.lastName]) expect(dump).not.toContain(secret);
  for (const step of happyWalk()) if (step.value.length > 3) expect(dump).not.toContain(`"${step.value}"`);

  // Server side: the CAPI mock saw the same event id, once, with hashed user data only.
  await expect
    .poll(async () => (await mockRequests<{ body?: unknown }>(request, 'meta')).length, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(1);
  const capi = JSON.stringify(await mockRequests(request, 'meta'));
  expect(capi).toContain(eventId!);
  for (const secret of [contact.email, contact.phone, contact.firstName, contact.lastName]) expect(capi).not.toContain(secret);
  for (const step of happyWalk()) if (step.value.length > 3) expect(capi).not.toContain(`"${step.value}"`);
});

test('a failed submit fires no Lead', async ({ page }) => {
  await page.route('**/api/leads', (route) =>
    route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'VALIDATION_FAILED', message: 'x', fields: {} }, request_id: 'e2e' }) }),
  );
  await reachContact(page, happyWalk(), uniqueContact());
  await page.getByTestId('contact-submit').click();
  await expect(page).toHaveURL(/\/contact$/);
  const calls = (await page.evaluate(() => (window as unknown as { __fbqCalls?: unknown[][] }).__fbqCalls ?? [])) as unknown[][];
  expect(calls.filter((c) => c[1] === 'Lead')).toHaveLength(0);
});
