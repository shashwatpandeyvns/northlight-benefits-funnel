/**
 * Submit failure then retry (TC-E4, TC-E5), duplicate submit (TC-E6), 422 field errors.
 * The API is routed to fail; the same Idempotency-Key must be reused on every attempt.
 * Contract: awaited submit, up to 3 automatic retries on 5xx/network/429 with the same key, error panel with a
 * Retry button reusing the key, 422 field errors from `error.fields`, `submit-error`, `submit-retry`.
 */
import { expect, test } from '@playwright/test';
import { ERROR_CODES } from '@funnel/shared';
import {
  adminLeads,
  captureLeadRequests,
  fullSubmit,
  leadCountForEmail,
  reachContact,
  uniqueContact,
  waitForLead,
} from './support/funnel';
import { shortestWalk } from './support/paths';

function errorBody(code: keyof typeof ERROR_CODES, fields?: Record<string, string>) {
  return JSON.stringify({ ok: false, error: { code, message: code, ...(fields ? { fields } : {}) }, request_id: 'e2e' });
}

test.describe('retry with one idempotency key', () => {
  test('503 twice then success: one lead, user sees the result, same key on all three requests', async ({ page, request }) => {
    const contact = uniqueContact();
    let calls = 0;
    await page.route('**/api/leads', async (route) => {
      calls += 1;
      if (calls <= 2) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: errorBody('STORAGE_UNAVAILABLE') });
      } else {
        await route.continue();
      }
    });
    const attempts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/leads') attempts.push(r.headers()['idempotency-key'] ?? '');
    });

    await fullSubmit(page, shortestWalk(), contact);
    expect(attempts).toHaveLength(3);
    expect(new Set(attempts).size).toBe(1);
    expect(attempts[0]).toBeTruthy();
    await waitForLead(request, contact.email);
    expect(await leadCountForEmail(request, contact.email)).toBe(1);
  });

  test('network error then success also retries with the same key', async ({ page, request }) => {
    const contact = uniqueContact();
    let calls = 0;
    const keys: string[] = [];
    await page.route('**/api/leads', async (route) => {
      calls += 1;
      keys.push(route.request().headers()['idempotency-key'] ?? '');
      if (calls === 1) await route.abort('connectionreset');
      else await route.continue();
    });
    await fullSubmit(page, shortestWalk(), contact);
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(new Set(keys).size).toBe(1);
    await waitForLead(request, contact.email);
  });

  test('429 is retried too', async ({ page }) => {
    const contact = uniqueContact();
    let calls = 0;
    await page.route('**/api/leads', async (route) => {
      calls += 1;
      if (calls === 1) {
        await route.fulfill({ status: 429, headers: { 'retry-after': '1' }, contentType: 'application/json', body: errorBody('RATE_LIMITED') });
      } else {
        await route.continue();
      }
    });
    await fullSubmit(page, shortestWalk(), contact);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  test('permanent failure: error panel, form data kept, Retry reuses the key and then succeeds', async ({ page, request }) => {
    const contact = uniqueContact();
    let failing = true;
    const keys: string[] = [];
    await page.route('**/api/leads', async (route) => {
      keys.push(route.request().headers()['idempotency-key'] ?? '');
      if (failing) await route.fulfill({ status: 500, contentType: 'application/json', body: errorBody('INTERNAL') });
      else await route.continue();
    });
    await reachContact(page, shortestWalk(), contact);
    await page.getByTestId('contact-submit').click();

    await expect(page.getByTestId('submit-error')).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/contact$/);
    // 1 attempt + 3 retries, all with the same key; nothing was lost from the form.
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(new Set(keys).size).toBe(1);
    await expect(page.getByTestId('first-name-input')).toHaveValue(contact.firstName);
    await expect(page.getByTestId('last-name-input')).toHaveValue(contact.lastName);
    expect((await page.getByTestId('phone-input').inputValue()).replace(/\D/g, '')).toBe(contact.phone);
    expect(await leadCountForEmail(request, contact.email)).toBe(0);

    failing = false;
    await page.getByTestId('submit-retry').click();
    await expect(page).toHaveURL(/\/result$/);
    expect(new Set(keys).size).toBe(1);
    await waitForLead(request, contact.email);
  });

  test('422 shows the field errors from the response and does not navigate', async ({ page }) => {
    const contact = uniqueContact();
    await page.route('**/api/leads', async (route) => {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: errorBody('VALIDATION_FAILED', { 'contact.phone': 'Enter a valid phone number' }),
      });
    });
    const leads = captureLeadRequests(page);
    await reachContact(page, shortestWalk(), contact);
    await page.getByTestId('contact-submit').click();
    await expect(page.getByTestId('phone-error')).toHaveText('Enter a valid phone number');
    await expect(page).toHaveURL(/\/contact$/);
    // A 422 is not retried automatically.
    expect(leads).toHaveLength(1);
  });
});

test.describe('duplicate submission', () => {
  test('double-click sends one request and creates one lead', async ({ page, request }) => {
    const contact = uniqueContact();
    const leads = captureLeadRequests(page);
    await page.route('**/api/leads', async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      await route.continue();
    });
    await reachContact(page, shortestWalk(), contact);
    await page.getByTestId('contact-submit').dblclick();
    await expect(page).toHaveURL(/\/result$/);
    expect(leads).toHaveLength(1);
    await waitForLead(request, contact.email);
    expect(await leadCountForEmail(request, contact.email)).toBe(1);
  });

  test('the same person submitting again later gets 200 but no second lead', async ({ browser, request }) => {
    const contact = uniqueContact();
    const walk = shortestWalk();
    const statuses: Array<number | null> = [];
    for (let i = 0; i < 2; i++) {
      // A fresh context is a new session, hence a new idempotency key.
      const context = await browser.newContext();
      const page = await context.newPage();
      const leads = captureLeadRequests(page);
      await fullSubmit(page, walk, contact);
      statuses.push(leads[0]!.status);
      await context.close();
    }
    expect(statuses).toEqual([200, 200]);
    await waitForLead(request, contact.email);
    const matches = (await adminLeads(request)).filter((l) => l.email === contact.email.toLowerCase());
    expect(matches).toHaveLength(1);
    expect(Number(matches[0]!.duplicate_count)).toBe(1);
  });
});
