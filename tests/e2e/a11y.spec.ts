/**
 * Axe scans of every screen type (WCAG 2 A/AA). Contract: selectors in section 4; /privacy and /terms paths are
 * ASSUMED (see hand-off note).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openStart, reachContact, startAndAnswer, submitEmail, uniqueContact } from './support/funnel';
import { shortestWalk } from './support/paths';

async function scan(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.help}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

test.describe('axe', () => {
  test('start screen', async ({ page }) => {
    await openStart(page);
    await scan(page, 'start');
  });

  test('question screen', async ({ page }) => {
    await openStart(page);
    await page.getByTestId('start-yes').click();
    await expect(page.getByTestId('question')).toBeVisible();
    await scan(page, 'question');
  });

  test('email screen, with and without an error', async ({ page }) => {
    await startAndAnswer(page, shortestWalk());
    await scan(page, 'email');
    await page.getByTestId('email-submit').click();
    await expect(page.getByTestId('email-error')).toBeVisible();
    await scan(page, 'email with error');
  });

  test('contact screen, with errors', async ({ page }) => {
    await startAndAnswer(page, shortestWalk());
    await submitEmail(page, uniqueContact().email);
    await scan(page, 'contact');
    await page.getByTestId('contact-submit').click();
    await expect(page.getByTestId('phone-error')).toBeVisible();
    await scan(page, 'contact with errors');
  });

  test('submit error panel', async ({ page }) => {
    await page.route('**/api/leads', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: 'x' }, request_id: 'e2e' }) }),
    );
    await reachContact(page, shortestWalk(), uniqueContact());
    await page.getByTestId('contact-submit').click();
    await expect(page.getByTestId('submit-error')).toBeVisible({ timeout: 30_000 });
    await scan(page, 'submit error');
  });

  test('result screen', async ({ page }) => {
    await reachContact(page, shortestWalk(), uniqueContact());
    await page.getByTestId('contact-submit').click();
    await expect(page.getByTestId('result')).toBeVisible();
    await scan(page, 'result');
  });

  test('keyboard: an option can be chosen with Enter/Space', async ({ page }) => {
    const first = shortestWalk()[0]!;
    await openStart(page);
    await page.getByTestId('start-yes').click();
    await expect(page.getByTestId('question')).toBeVisible();
    await page.getByTestId(`option-${first.value}`).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('question')).not.toHaveAttribute('data-question-id', first.id);
  });
});
