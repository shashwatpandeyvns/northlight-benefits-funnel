/**
 * Happy path, TC-E1 (mobile and desktop projects).
 * Contract: routes `/`, `/q/<n>`, `/email`, `/contact`, `/result`; selectors; POST /api/leads with Idempotency-Key;
 * result shown only after a 200; lead stored in D1; no contact data in the URL or title.
 */
import { expect, test } from '@playwright/test';
import { CONSENT_REGISTRY, FUNNEL_ID, FUNNEL_VERSION, currentConsent, eventIdFromIdempotencyKey, idempotencyKeySchema } from '@funnel/shared';
import { adminLeadDetail, captureLeadRequests, fullSubmit, reachContact, uniqueContact, waitForLead } from './support/funnel';
import { happyWalk } from './support/paths';

test('a visitor completes the funnel and the lead is stored', async ({ page, request }) => {
  const contact = uniqueContact();
  const walk = happyWalk();
  const leads = captureLeadRequests(page);

  await fullSubmit(page, walk, contact);

  // One request, one success, awaited before navigation.
  expect(leads).toHaveLength(1);
  const lead = leads[0]!;
  expect(lead.status).toBe(200);

  // Header and body match the contract.
  const key = lead.headers['idempotency-key'];
  expect(idempotencyKeySchema.safeParse(key).success).toBe(true);
  expect(lead.body.funnel_id).toBe(FUNNEL_ID);
  expect(lead.body.funnel_version).toBe(FUNNEL_VERSION);
  expect(lead.body.start.answer).toBe('yes');
  expect(lead.body.answers.map((a) => [a.question_id, a.value])).toEqual(walk.map((s) => [s.id, s.value]));
  expect(lead.body.contact).toMatchObject({ email: contact.email, first_name: contact.firstName, last_name: contact.lastName });
  // The client sends the normalized form (+1XXXXXXXXXX); compare the 10 national digits.
  expect(lead.body.contact.phone.replace(/\D/g, '').slice(-10)).toBe(contact.phone);
  expect(lead.body.consents).toEqual([{ type: 'contact_tcpa', granted: true, text_version: currentConsent('contact_tcpa').version }]);
  expect(CONSENT_REGISTRY.some((c) => c.version === lead.body.consents[0]!.text_version)).toBe(true);
  expect(lead.body.hp ?? '').toBe('');
  // The client never sends consent text.
  expect(JSON.stringify(lead.body)).not.toContain('ESIGN');

  // Result screen, no PII in URL or title, title unchanged.
  await expect(page).toHaveURL(/\/result$/);
  expect(page.url()).not.toContain('@');
  expect(page.url()).not.toContain(contact.phone);
  await expect(page).toHaveTitle('Get Started');

  // The lead is in D1, answers stored, qualification stays unknown, event id is derivable.
  const stored = await waitForLead(request, contact.email);
  expect(stored.attorney_represented ? 1 : 0).toBe(0);
  const detail = await adminLeadDetail(request, stored.id);
  const keys = detail.answers.map((a) => a.question_key);
  expect(keys).toContain('start_age_gate');
  for (const step of walk) expect(keys).toContain(step.id);
  expect(eventIdFromIdempotencyKey(key!)).toBe(`lead-${key!.toLowerCase()}`);
});

test('the result screen is not reachable before the server answers 200', async ({ page }) => {
  const contact = uniqueContact();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/leads', async (route) => {
    await gate;
    await route.continue();
  });
  await reachContact(page, happyWalk(), contact);
  await page.getByTestId('contact-submit').click();
  await expect(page.getByTestId('contact-submit')).toBeDisabled();
  await expect(page).toHaveURL(/\/contact$/);
  release();
  await expect(page).toHaveURL(/\/result$/);
});
