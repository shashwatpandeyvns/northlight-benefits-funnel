/**
 * Shared helpers for the E2E specs. Written against the contract in docs/IMPLEMENTATION_WAVES.md section 4
 * (routes and data-testid values). Nothing here has been run against the real frontend yet.
 */
import { expect } from '@playwright/test';
import type { APIRequestContext, Page, Request, Response } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { Walk } from './paths';

export const MOCKS = {
  airtable: 'http://127.0.0.1:8789',
  meta: 'http://127.0.0.1:8788',
} as const;

/** Fake token that start-worker.ts passes to the local Worker. Not a secret. */
export const ADMIN_TOKEN = 'e2e-admin-token-not-a-secret';

export interface Contact {
  email: string;
  firstName: string;
  lastName: string;
  /** Digits only, e.g. "2425550142". Always a 555-01xx number. */
  phone: string;
  /** What the phone input should show after formatting, e.g. "(242) 555-0142". */
  phoneDisplay: string;
}

const NAMES = [
  ['Ada', 'Example'],
  ['Grace', 'Sample'],
  ['Alan', 'Testperson'],
  ['Edsger', 'Fixture'],
  ['Barbara', 'Placeholder'],
] as const;

/** Unique synthetic contact (example.com, 555-01xx) so parallel tests never collide on the dedupe key. */
export function uniqueContact(): Contact {
  const d = () => 2 + Math.floor(Math.random() * 8);
  const area = `${d()}${d()}${d()}`;
  const xx = String(Math.floor(Math.random() * 100)).padStart(2, '0');
  const local = `55501${xx}`;
  const [first, last] = NAMES[Math.floor(Math.random() * NAMES.length)]!;
  return {
    email: `e2e-${randomUUID().slice(0, 12)}@example.com`,
    firstName: first,
    lastName: last,
    phone: `${area}${local}`,
    phoneDisplay: `(${area}) ${local.slice(0, 3)}-${local.slice(3)}`,
  };
}

// ---------------------------------------------------------------------------
// Navigation helpers
// ---------------------------------------------------------------------------

export async function openStart(page: Page, query = ''): Promise<void> {
  await page.goto(`/${query}`);
  await expect(page.getByTestId('start-yes')).toBeVisible();
}

export async function answerCurrent(page: Page, expectedId: string, value: string): Promise<void> {
  await expect(page.getByTestId('question')).toHaveAttribute('data-question-id', expectedId);
  await page.getByTestId(`option-${value}`).click();
}

/** Answers every question of `walk` in order, then waits for the email step. Starts from the first question screen. */
export async function answerWalk(page: Page, walk: Walk): Promise<void> {
  for (const step of walk) await answerCurrent(page, step.id, step.value);
  await expect(page).toHaveURL(/\/email$/);
}

export async function startAndAnswer(page: Page, walk: Walk, query = ''): Promise<void> {
  await openStart(page, query);
  await page.getByTestId('start-yes').click();
  await answerWalk(page, walk);
}

export async function submitEmail(page: Page, email: string): Promise<void> {
  await page.getByTestId('email-input').fill(email);
  await page.getByTestId('email-submit').click();
  await expect(page).toHaveURL(/\/contact$/);
}

export async function fillContact(page: Page, c: Contact): Promise<void> {
  await page.getByTestId('first-name-input').fill(c.firstName);
  await page.getByTestId('last-name-input').fill(c.lastName);
  await page.getByTestId('phone-input').fill(c.phone);
}

/** Start screen through to the contact screen with every field filled but not submitted. */
export async function reachContact(page: Page, walk: Walk, contact: Contact, query = ''): Promise<void> {
  await startAndAnswer(page, walk, query);
  await submitEmail(page, contact.email);
  await fillContact(page, contact);
}

export async function fullSubmit(page: Page, walk: Walk, contact: Contact, query = ''): Promise<void> {
  await reachContact(page, walk, contact, query);
  await page.getByTestId('contact-submit').click();
  await expect(page).toHaveURL(/\/result$/);
  await expect(page.getByTestId('result')).toBeVisible();
}

// ---------------------------------------------------------------------------
// Network capture
// ---------------------------------------------------------------------------

export interface CapturedLead {
  headers: Record<string, string>;
  /** Parsed JSON body of POST /api/leads. */
  body: LeadBody;
  status: number | null;
}

export interface LeadBody {
  funnel_id: string;
  funnel_version: string;
  variant: string;
  start: { answer: string; age_threshold: number };
  answers: Array<{ question_id: string; value: string }>;
  contact: { email: string; first_name: string; last_name: string; phone: string };
  consents: Array<{ type: string; granted: boolean; text_version: string }>;
  attribution: Record<string, string | null | undefined>;
  client: { started_at: string; submitted_at: string; page_url: string };
  hp?: string;
}

const isLeadsPost = (r: Request): boolean => r.method() === 'POST' && new URL(r.url()).pathname === '/api/leads';

/** Records every POST /api/leads the page makes, with the response status once it arrives. */
export function captureLeadRequests(page: Page): CapturedLead[] {
  const captured: CapturedLead[] = [];
  const byRequest = new Map<Request, CapturedLead>();
  page.on('request', (r) => {
    if (!isLeadsPost(r)) return;
    const entry: CapturedLead = { headers: r.headers(), body: r.postDataJSON() as LeadBody, status: null };
    byRequest.set(r, entry);
    captured.push(entry);
  });
  page.on('response', (res: Response) => {
    const entry = byRequest.get(res.request());
    if (entry) entry.status = res.status();
  });
  return captured;
}

/** Every request URL the page makes (documents, scripts, fetches, images). */
export function captureAllRequestUrls(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  return urls;
}

export function captureConsole(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (m) => lines.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => lines.push(`pageerror: ${e.message}`));
  return lines;
}

// ---------------------------------------------------------------------------
// Mocks and admin API
// ---------------------------------------------------------------------------

export async function resetMocks(request: APIRequestContext): Promise<void> {
  await request.post(`${MOCKS.airtable}/__reset`);
  await request.post(`${MOCKS.meta}/__reset`);
}

export async function mockRequests<T = unknown>(request: APIRequestContext, which: keyof typeof MOCKS): Promise<T[]> {
  const res = await request.get(`${MOCKS[which]}/__requests`);
  return (await res.json()) as T[];
}

const adminHeaders = { authorization: `Bearer ${ADMIN_TOKEN}` };

export interface AdminLead {
  id: string;
  email?: string | null;
  attorney_represented?: number | boolean;
  duplicate_count?: number;
  variant?: string | null;
  [key: string]: unknown;
}

/** Leads visible through GET /api/admin/leads (API_SPEC section 3). Shape beyond `items` is assumed from LeadRow. */
export async function adminLeads(request: APIRequestContext): Promise<AdminLead[]> {
  const res = await request.get('/api/admin/leads?limit=200', { headers: adminHeaders });
  expect(res.status(), 'admin leads list').toBe(200);
  const body = (await res.json()) as { items: AdminLead[] };
  return body.items;
}

/** Polls the admin list until a lead with this email shows up. */
export async function waitForLead(request: APIRequestContext, email: string): Promise<AdminLead> {
  let found: AdminLead | undefined;
  await expect
    .poll(
      async () => {
        found = (await adminLeads(request)).find((l) => l.email === email.toLowerCase());
        return found !== undefined;
      },
      { message: `lead for ${email} should be stored`, timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

export async function leadCountForEmail(request: APIRequestContext, email: string): Promise<number> {
  return (await adminLeads(request)).filter((l) => l.email === email.toLowerCase()).length;
}

export interface AdminLeadDetail {
  lead: AdminLead;
  answers: Array<{ question_key: string; answer_value: string; step_index: number }>;
  [key: string]: unknown;
}

export async function adminLeadDetail(request: APIRequestContext, id: string): Promise<AdminLeadDetail> {
  const res = await request.get(`/api/admin/leads/${id}`, { headers: adminHeaders });
  expect(res.status(), 'admin lead detail').toBe(200);
  const body = (await res.json()) as Record<string, unknown>;
  // Accept either { lead, answers } or { item: { ..., answers } } until the admin shape is merged.
  const lead = (body.lead ?? body.item ?? body) as AdminLead;
  const answers = (body.answers ?? (lead as { answers?: unknown }).answers ?? []) as AdminLeadDetail['answers'];
  return { lead, answers, ...body };
}
