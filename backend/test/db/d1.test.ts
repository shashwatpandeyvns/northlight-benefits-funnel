import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';
import { createRepositories } from '../../src/db';
import { repositorySuite } from './repository.suite';

const TABLES = ['funnel_events', 'execution_logs', 'destination_state', 'outbox', 'attribution', 'consents', 'lead_answers', 'leads'];

export async function clearAll(): Promise<void> {
  await env.DB.batch(TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}

export async function countAll(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of TABLES) out[t] = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())!.n;
  return out;
}

beforeEach(clearAll);

repositorySuite('D1 (local workerd)', async () => ({ repos: createRepositories(env.DB), counts: countAll }));
