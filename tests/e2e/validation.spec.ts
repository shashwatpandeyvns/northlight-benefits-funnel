/**
 * Email and phone validation, TC-E10, including the reference defect `25550100100`.
 * Messages come from @funnel/shared. Contract: email-input/email-error/email-submit, first-name-*, last-name-*,
 * phone-*, contact-submit; "no request sent" on invalid input.
 */
import { expect, test } from '@playwright/test';
import { EMAIL_ERRORS, NAME_ERRORS, PHONE_ERRORS } from '@funnel/shared';
import { captureLeadRequests, fillContact, reachContact, startAndAnswer, submitEmail, uniqueContact } from './support/funnel';
import { shortestWalk } from './support/paths';

test.describe('email step', () => {
  test('empty and malformed emails show the shared messages and do not advance', async ({ page }) => {
    await startAndAnswer(page, shortestWalk());
    await page.getByTestId('email-submit').click();
    await expect(page.getByTestId('email-error')).toHaveText(EMAIL_ERRORS.required);
    await expect(page).toHaveURL(/\/email$/);

    await page.getByTestId('email-input').fill('a@b');
    await page.getByTestId('email-submit').click();
    await expect(page.getByTestId('email-error')).toHaveText(EMAIL_ERRORS.invalid);
    await expect(page).toHaveURL(/\/email$/);
  });

  test('the error clears when the visitor types', async ({ page }) => {
    await startAndAnswer(page, shortestWalk());
    await page.getByTestId('email-submit').click();
    await expect(page.getByTestId('email-error')).toBeVisible();
    await page.getByTestId('email-input').fill('x');
    await expect(page.getByTestId('email-error')).toHaveCount(0);
  });

  test('a valid email continues to the contact step', async ({ page }) => {
    await startAndAnswer(page, shortestWalk());
    await submitEmail(page, uniqueContact().email);
  });
});

test.describe('contact step', () => {
  test('empty submit shows Required on all three fields and sends nothing', async ({ page }) => {
    const leads = captureLeadRequests(page);
    await startAndAnswer(page, shortestWalk());
    await submitEmail(page, uniqueContact().email);
    await page.getByTestId('contact-submit').click();
    await expect(page.getByTestId('first-name-error')).toHaveText(NAME_ERRORS.required);
    await expect(page.getByTestId('last-name-error')).toHaveText(NAME_ERRORS.required);
    await expect(page.getByTestId('phone-error')).toHaveText(PHONE_ERRORS.required);
    await expect(page).toHaveURL(/\/contact$/);
    expect(leads).toHaveLength(0);
  });

  test('empty fields show their error on blur', async ({ page }) => {
    await startAndAnswer(page, shortestWalk());
    await submitEmail(page, uniqueContact().email);
    await page.getByTestId('first-name-input').focus();
    await page.getByTestId('first-name-input').blur();
    await expect(page.getByTestId('first-name-error')).toHaveText(NAME_ERRORS.required);
  });

  test('phone formats as the visitor types', async ({ page }) => {
    const contact = uniqueContact();
    await startAndAnswer(page, shortestWalk());
    await submitEmail(page, contact.email);
    await page.getByTestId('phone-input').pressSequentially(contact.phone);
    await expect(page.getByTestId('phone-input')).toHaveValue(contact.phoneDisplay);
  });

  test('25550100100 is rejected and all 11 digits stay visible (reference defect)', async ({ page }) => {
    const leads = captureLeadRequests(page);
    const contact = uniqueContact();
    await startAndAnswer(page, shortestWalk());
    await submitEmail(page, contact.email);
    await fillContact(page, { ...contact, phone: '25550100100' });
    await page.getByTestId('contact-submit').click();
    await expect(page.getByTestId('phone-error')).toHaveText(PHONE_ERRORS.invalid);
    const shown = await page.getByTestId('phone-input').inputValue();
    expect(shown.replace(/\D/g, '')).toBe('25550100100');
    expect(leads).toHaveLength(0);
  });

  for (const bad of ['555010', '55501001001', '123']) {
    test(`phone "${bad}" is rejected`, async ({ page }) => {
      const leads = captureLeadRequests(page);
      const contact = uniqueContact();
      await reachContact(page, shortestWalk(), { ...contact, phone: bad });
      await page.getByTestId('contact-submit').click();
      await expect(page.getByTestId('phone-error')).toHaveText(PHONE_ERRORS.invalid);
      expect(leads).toHaveLength(0);
    });
  }

  test('an 11-digit number starting with 1 is accepted', async ({ page }) => {
    const leads = captureLeadRequests(page);
    const contact = uniqueContact();
    await reachContact(page, shortestWalk(), { ...contact, phone: `1${contact.phone}` });
    await page.getByTestId('contact-submit').click();
    await expect(page).toHaveURL(/\/result$/);
    expect(leads).toHaveLength(1);
    expect(leads[0]!.body.contact.phone.replace(/\D/g, '')).toMatch(new RegExp(`^1?${contact.phone}$`));
  });
});
