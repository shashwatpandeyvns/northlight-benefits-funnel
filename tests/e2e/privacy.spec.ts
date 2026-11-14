/**
 * Privacy rules (docs/SECURITY_PRIVACY.md as summarised in IMPLEMENTATION_WAVES rule 6), Meta disabled:
 * no third-party requests, no localStorage/cookies, sessionStorage cleared after submit, no PII in URL/title,
 * first-party events never carry answer values or contact data.
 */
import { expect, test } from '@playwright/test';
import { QUESTIONS } from '@funnel/shared';
import { captureAllRequestUrls, fullSubmit, startAndAnswer, uniqueContact } from './support/funnel';
import { happyWalk, shortestWalk } from './support/paths';

const ORIGIN_HOST = '127.0.0.1';

test('with Meta disabled the browser only talks to the first-party origin', async ({ page }) => {
  const urls = captureAllRequestUrls(page);
  await fullSubmit(page, happyWalk(), uniqueContact());
  const foreign = urls.filter((u) => !u.startsWith('data:') && !u.startsWith('blob:') && new URL(u).hostname !== ORIGIN_HOST);
  expect(foreign).toEqual([]);
});

test('nothing persistent is written: no cookies, no localStorage', async ({ page, context }) => {
  await fullSubmit(page, happyWalk(), uniqueContact());
  expect((await context.cookies()).filter((c) => !c.httpOnly || c.name)).toEqual([]);
  const local = await page.evaluate(() => Object.keys(localStorage));
  expect(local).toEqual([]);
});

test('sessionStorage holds no contact data after the lead is submitted', async ({ page }) => {
  const contact = uniqueContact();
  await fullSubmit(page, happyWalk(), contact);
  const dump = await page.evaluate(() => JSON.stringify({ ...sessionStorage }));
  for (const secret of [contact.email, contact.phone, contact.firstName, contact.lastName]) expect(dump).not.toContain(secret);
});

test('no screen puts email or phone in the URL or title', async ({ page }) => {
  const contact = uniqueContact();
  const seen: string[] = [];
  page.on('framenavigated', (f) => seen.push(f.url()));
  await fullSubmit(page, shortestWalk(), contact);
  for (const url of seen) {
    expect(url).not.toContain(encodeURIComponent(contact.email));
    expect(url).not.toContain(contact.email);
    expect(url).not.toContain(contact.phone);
  }
  await expect(page).toHaveTitle('Get Started');
});

test('first-party events never contain answer values or contact data', async ({ page }) => {
  const contact = uniqueContact();
  const events: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/events') events.push(r.postData() ?? '');
  });
  const walk = happyWalk();
  await fullSubmit(page, walk, contact);
  expect(events.length).toBeGreaterThan(0);
  const all = events.join('\n');
  for (const secret of [contact.email, contact.phone, contact.firstName, contact.lastName]) expect(all).not.toContain(secret);
  // No answer value may appear as a value of any property (option values of the questions that were answered).
  const optionValues = new Set(walk.map((s) => s.value));
  const parsed = events.flatMap((e) => {
    try {
      const j = JSON.parse(e) as unknown;
      const batch = j as { events?: unknown };
      return Array.isArray(batch.events) ? batch.events : [];
    } catch {
      return [];
    }
  }) as Array<Record<string, unknown>>;
  const allowedNames = ['funnel_view', 'step_view', 'step_complete', 'email_view', 'contact_view', 'submit_attempt', 'submit_success', 'submit_error', 'result_view'];
  for (const ev of parsed) {
    expect(allowedNames).toContain(ev.name);
    // step_key is a question id (not an answer); the schema is strict, so any other key would fail the API anyway.
    expect(Object.keys(ev).every((k) => ['name', 'step_key', 'step_index', 'at'].includes(k))).toBe(true);
    const flat = JSON.stringify({ step_key: ev.step_key });
    for (const v of optionValues) {
      if (v.length > 3) expect(flat).not.toContain(`"${v}"`);
    }
  }
  expect(QUESTIONS.length).toBe(22);
});

test('the start screen alone does not call /api/leads', async ({ page }) => {
  let posted = false;
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/leads') posted = true;
  });
  await startAndAnswer(page, shortestWalk());
  expect(posted).toBe(false);
});
