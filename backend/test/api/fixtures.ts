/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers read untyped JSON and D1 rows */
import { currentConsent } from '@funnel/shared';
import type { LeadSubmission } from '@funnel/shared';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { createApp } from '../../src/app';
import type { AppEnv } from '../../src/app';
import { createRepositories } from '../../src/db';
import type { Env } from '../../src/env';
import { createLeadsRoutes } from '../../src/routes/leads';

export const TABLES = ['funnel_events', 'execution_logs', 'destination_state', 'outbox', 'attribution', 'consents', 'lead_answers', 'leads'];

export async function clearAll(): Promise<void> {
  await env.DB.batch(TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}

export async function countAll(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of TABLES) out[t] = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())!.n;
  return out;
}

export function totalRows(c: Record<string, number>): number {
  return Object.values(c).reduce((a, b) => a + b, 0);
}

export function testEnv(over: Record<string, unknown> = {}): Env {
  return { ...(env as unknown as Env), DEDUPE_PEPPER: 'test-pepper', ...over } as Env;
}

const consent = currentConsent('contact_tcpa');

export function validBody(): LeadSubmission {
  return {
    funnel_id: 'ssd-qualification',
    funnel_version: '1.0.0',
    variant: 'default',
    start: { answer: 'yes', age_threshold: 40 },
    answers: [
      { question_id: 'receiving_ben', value: 'none' },
      { question_id: 'page_sm72h5', value: 'gt_20_hours' },
      { question_id: 'fiveyearwork', value: 'gt_6_years' },
      { question_id: 'outofwork', value: 'no' },
      { question_id: 'visit', value: 'yes' },
      { question_id: 'page_igxwft', value: 'yes' },
      { question_id: 'attorney', value: 'no' },
      { question_id: 'page_9rrpa3', value: 'no' },
      { question_id: 'page_1kwm6b', value: 'female' },
      { question_id: 'page_uhs14w', value: '55_63' },
      { question_id: 'page_8w2qbu', value: 'married' },
    ],
    contact: { email: ' Ada@Example.com ', first_name: ' Ada ', last_name: 'Example', phone: '(555) 010-0100' },
    consents: [{ type: 'contact_tcpa', granted: true, text_version: consent.version }],
    attribution: {
      utm_source: 'facebook',
      utm_medium: 'paid',
      utm_campaign: 'c1',
      fbclid: null,
      fbp: 'fb.1.1700000000000.123',
      landing_url: 'https://example.com/',
      referrer: null,
    },
    client: {
      started_at: '2026-11-14T10:00:00.000Z',
      submitted_at: '2026-11-14T10:01:10.000Z',
      page_url: 'https://example.com/contact',
    },
    hp: '',
  };
}

export function attorneyYesBody(): LeadSubmission {
  const b = validBody();
  const i = b.answers.findIndex((a) => a.question_id === 'attorney');
  b.answers.splice(i, 1, { question_id: 'attorney', value: 'yes' }, { question_id: 'attorneyfirm', value: 'other_none' });
  return b;
}

export function newKey(): string {
  return crypto.randomUUID();
}

/** Mounts createLeadsRoutes with injected deps behind a request-id middleware like createApp's. */
export function miniApp(deps: Parameters<typeof createLeadsRoutes>[0] = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => {
    c.set('requestId', crypto.randomUUID());
    await next();
  });
  app.route('/api/leads', createLeadsRoutes({ repos: (e) => createRepositories(e.DB), ...deps }));
  return app;
}

export interface Sent {
  res: Response;
  json: any;
  text: string;
}

export interface SendInit {
  method?: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  /** undefined: fresh UUID; null: no header. */
  key?: string | null;
  env?: Env;
  app?: Hono<AppEnv>;
}

export async function send(path: string, init: SendInit = {}): Promise<Sent> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...init.headers };
  if (init.key !== null && path === '/api/leads') headers['Idempotency-Key'] = init.key ?? newKey();
  const method = init.method ?? 'POST';
  const ctx = createExecutionContext();
  const app = init.app ?? createApp();
  const payload = init.rawBody ?? (init.body === undefined ? undefined : JSON.stringify(init.body));
  const res = await app.request(path, { method, headers, body: method === 'GET' ? undefined : payload }, init.env ?? testEnv(), ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { res, json, text };
}
