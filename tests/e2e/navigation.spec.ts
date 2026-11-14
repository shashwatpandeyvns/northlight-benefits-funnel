/**
 * Direct-access guards, Back/Forward, visible back control, progress, title (TC-E7, TC-E8).
 * Contract: guards redirect to `/` when state is missing; `<title>` stays "Get Started"; `back`; `progress`.
 */
import { expect, test } from '@playwright/test';
import { QUESTIONS } from '@funnel/shared';
import { answerCurrent, openStart } from './support/funnel';
import { shortestWalk } from './support/paths';

test.describe('direct access without state redirects to the start', () => {
  const paths = [...QUESTIONS.map((_, i) => `/q/${i + 1}`), '/email', '/contact', '/result'];
  for (const path of paths) {
    test(`${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId('start-yes')).toBeVisible();
    });
  }
});

test.describe('history and back control', () => {
  test('visible Back returns to the previous question and keeps the answer reachable', async ({ page }) => {
    const walk = shortestWalk();
    await openStart(page);
    await page.getByTestId('start-yes').click();
    await answerCurrent(page, walk[0]!.id, walk[0]!.value);
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', walk[1]!.id);
    await page.getByTestId('back').click();
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', walk[0]!.id);
  });

  test('browser Back and Forward move between questions without losing state', async ({ page }) => {
    const walk = shortestWalk();
    await openStart(page);
    await page.getByTestId('start-yes').click();
    await answerCurrent(page, walk[0]!.id, walk[0]!.value);
    await answerCurrent(page, walk[1]!.id, walk[1]!.value);
    // wait for the 260 ms auto-advance before using browser history
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', walk[2]!.id);
    await page.goBack();
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', walk[1]!.id);
    await page.goForward();
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', walk[2]!.id);
  });

  test('changing an earlier answer re-routes and never skips required questions', async ({ page }) => {
    await openStart(page);
    await page.getByTestId('start-yes').click();
    await answerCurrent(page, 'receiving_ben', 'ssd');
    await answerCurrent(page, 'page_sm72h5', 'not_working');
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', 'lastworked');
    await page.getByTestId('back').click();
    await answerCurrent(page, 'page_sm72h5', 'gt_20_hours');
    // the conditional question is skipped after the answer changed
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', 'fiveyearwork');
  });

  test('progress never decreases while answering forward and the title never changes', async ({ page }) => {
    const walk = shortestWalk();
    await openStart(page);
    await expect(page).toHaveTitle('Get Started');
    await page.getByTestId('start-yes').click();
    let last = -1;
    for (const step of walk) {
      await expect(page).toHaveTitle('Get Started');
      const now = Number(await page.getByTestId('progress').getAttribute('aria-valuenow'));
      expect(now).toBeGreaterThanOrEqual(last);
      last = now;
      await answerCurrent(page, step.id, step.value);
    }
    await expect(page).toHaveTitle('Get Started');
  });

  test('a reload in the middle of the funnel does not crash (state kept or redirected to start)', async ({ page }) => {
    const walk = shortestWalk();
    await openStart(page);
    await page.getByTestId('start-yes').click();
    await answerCurrent(page, walk[0]!.id, walk[0]!.value);
    await page.reload();
    await expect(page.getByTestId('question').or(page.getByTestId('start-yes'))).toBeVisible();
  });
});
