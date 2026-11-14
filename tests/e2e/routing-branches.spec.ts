/**
 * One spec per branch of the REPORT.md question table (TC-E2 replacement).
 * Walks are generated from @funnel/shared: every option and every routing edge is exercised at least once,
 * including question 6 with all three question-2 answers and attorney = yes.
 * Contract: `/q/<order>` routes, `question` + `data-question-id`, `progress` + `aria-valuenow`, `progressPercent`.
 */
import { expect, test } from '@playwright/test';
import { getQuestion, progressPercent } from '@funnel/shared';
import { adminLeadDetail, adminLeads, answerCurrent, fullSubmit, openStart, uniqueContact, waitForLead } from './support/funnel';
import { coveringWalks, findWalk, questionOrder } from './support/paths';

const covering = coveringWalks();

test.describe('every routing branch reaches the email step', () => {
  covering.forEach(({ walk, newEdges }, index) => {
    const label = newEdges[0] ?? 'walk';
    test(`walk ${String(index + 1).padStart(2, '0')} (${walk.length} questions) covers ${label}`, async ({ page }) => {
      await openStart(page);
      await page.getByTestId('start-yes').click();

      let lastProgress = 0;
      for (const step of walk) {
        await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', step.id);
        // URL uses the question's order number.
        await expect(page).toHaveURL(new RegExp(`/q/${questionOrder(step.id)}$`));
        // Progress follows progressPercent and never goes backwards while walking forward.
        const expected = progressPercent(step.id);
        await expect(page.getByTestId('progress')).toHaveAttribute('aria-valuenow', String(expected));
        expect(expected).toBeGreaterThanOrEqual(lastProgress);
        lastProgress = expected;
        // The text shown comes from the shared flow data.
        await expect(page.getByTestId('question')).toContainText(getQuestion(step.id).text);
        await answerCurrent(page, step.id, step.value);
      }
      await expect(page).toHaveURL(/\/email$/);
    });
  });
});

test.describe('question 6 depends on question 2', () => {
  for (const q2 of ['not_working', 'lte_20_hours', 'gt_20_hours']) {
    test(`question 2 = ${q2}, question 6 = yes goes to ${q2 === 'not_working' ? 'conditionstart' : 'visit'}`, async ({ page }) => {
      const walk = findWalk((a) => a.page_sm72h5 === q2 && a.outofwork === 'yes');
      await openStart(page);
      await page.getByTestId('start-yes').click();
      for (const step of walk) {
        await answerCurrent(page, step.id, step.value);
        if (step.id === 'outofwork') {
          await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', q2 === 'not_working' ? 'conditionstart' : 'visit');
          break;
        }
      }
    });
  }
});

test.describe('attorney = yes is flagged but accepted like any other path', () => {
  test('full submit stores attorney_represented = 1, answer and firm', async ({ page, request }) => {
    const walk = findWalk((a) => a.attorney === 'yes');
    expect(walk.some((s) => s.id === 'attorneyfirm')).toBe(true);
    const contact = uniqueContact();
    await fullSubmit(page, walk, contact);

    const stored = await waitForLead(request, contact.email);
    expect(Number(stored.attorney_represented)).toBe(1);
    const detail = await adminLeadDetail(request, stored.id);
    const byKey = Object.fromEntries(detail.answers.map((a) => [a.question_key, a.answer_value]));
    expect(byKey.attorney).toBe('yes');
    expect(byKey.attorneyfirm).toBe(walk.find((s) => s.id === 'attorneyfirm')!.value);
    expect((await adminLeads(request)).filter((l) => l.email === contact.email.toLowerCase())).toHaveLength(1);
  });
});

test.describe('start screen answers', () => {
  test('NO on the age question also continues to the first question', async ({ page }) => {
    await openStart(page);
    await page.getByTestId('start-no').click();
    await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', 'receiving_ben');
  });
});
