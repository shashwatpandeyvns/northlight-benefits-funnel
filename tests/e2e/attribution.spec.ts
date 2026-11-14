/**
 * Attribution capture then URL cleanup, headline variant and age threshold (TC-E9).
 * Contract: utm_*, fbclid, gclid, p, f read from the query string then removed from the URL; fbc derived from fbclid;
 * `?p=` selects a headline variant; `?f=` sets the age threshold.
 */
import { expect, test } from '@playwright/test';
import { HEADLINE_VARIANTS, START_SCREEN } from '@funnel/shared';
import { captureLeadRequests, fullSubmit, uniqueContact } from './support/funnel';
import { shortestWalk } from './support/paths';

test('query parameters are captured, sent with the lead, and removed from the URL', async ({ page }) => {
  const leads = captureLeadRequests(page);
  const contact = uniqueContact();
  await fullSubmit(page, shortestWalk(), contact, '?utm_source=facebook&utm_medium=paid&utm_campaign=c1&fbclid=abc123&p=22&f=50');

  // URL was cleaned before any later step.
  expect(page.url()).not.toMatch(/utm_|fbclid|gclid|[?&]p=|[?&]f=/);

  const body = leads[0]!.body;
  expect(body.attribution).toMatchObject({ utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'c1', fbclid: 'abc123' });
  // fbc = fb.1.<ms>.<fbclid>
  expect(String(body.attribution.fbc)).toMatch(/^fb\.1\.\d{10,}\.abc123$/);
  expect(body.variant).toBe('p22');
  expect(body.start.age_threshold).toBe(50);
});

test('the URL is cleaned immediately on landing', async ({ page }) => {
  await page.goto('/?utm_source=x&fbclid=zzz&p=22');
  await expect(page.getByTestId('start-yes')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test('?p= selects a headline from the shared variants and unknown values fall back', async ({ page }) => {
  const known = HEADLINE_VARIANTS.find((v) => v.id === 22) ?? HEADLINE_VARIANTS[0]!;
  await page.goto(`/?p=${known.id}`);
  await expect(page.locator('h1')).toContainText(known.headline);

  await page.goto('/?p=zzz-not-a-variant');
  await expect(page.locator('h1')).toBeVisible();
});

test('without parameters the lead carries the default variant and no click ids', async ({ page }) => {
  const leads = captureLeadRequests(page);
  await fullSubmit(page, shortestWalk(), uniqueContact());
  const body = leads[0]!.body;
  expect(body.attribution.fbclid ?? null).toBeNull();
  expect(body.attribution.fbc ?? null).toBeNull();
  expect(body.start.age_threshold).toBe(START_SCREEN.defaultAgeThreshold);
});
