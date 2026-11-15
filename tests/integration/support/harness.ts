/* eslint-disable @typescript-eslint/no-explicit-any -- the harness reads untyped JSON from the Worker and rows from sqlite */
/**
 * Integration harness: a REAL `wrangler dev --local --test-scheduled` Worker on a FRESH local D1 (temp dir), plus
 * helpers to call it, to trigger the scheduled handler, and to read or backdate rows in the local sqlite file.
 *
 * Everything is local and fake: no login, no remote D1, no deploy, no real Airtable/Meta/Slack. Vars are passed with
 * `--var`, so nothing is written under backend/ and no secret is needed.
 */
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { FUNNEL_ID, FUNNEL_VERSION, currentConsent } from '@funnel/shared';
import { happyWalk } from '../../e2e/support/paths';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const wranglerBin = join(repoRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const wranglerConfig = join(here, 'wrangler.integration.toml');

export const ADMIN_TOKEN = 'integration-admin-token-not-a-secret';
export const FETCH_TIMEOUT_MS = 30_000;
export const CRON_OUTBOX = '*/5 * * * *';
export const CRON_RETENTION = '17 3 * * *';
export const DAY_MS = 86_400_000;

async function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface WorkerOptions {
  /** Extra or overriding vars (all fake). */
  vars?: Record<string, string>;
}

export interface Lead {
  email: string;
  id: string;
}

type Param = string | number | null;

export interface Worker {
  readonly baseUrl: string;
  /** Raw request to the Worker. */
  request(path: string, init?: RequestInit): Promise<Response>;
  /** Admin API call; returns status and parsed JSON. */
  admin(path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; json: any }>;
  /** POSTs a valid lead. Returns the HTTP status, the response body, and the lead (id looked up in local D1). */
  submitLead(over?: { ip?: string; email?: string }): Promise<{ status: number; body: any; lead: Lead | null }>;
  /** Triggers the REAL scheduled handler through wrangler's --test-scheduled endpoint. */
  scheduled(cron: string): Promise<Response>;
  /** Runs SQL against the local D1 sqlite file (test-only backdating and inspection). Returns rows for SELECT. */
  sql<T = any>(query: string, ...params: Param[]): T[];
  /** Processor-level failures (record_failed, claim_failed, processor_failed) from execution_logs, oldest first. */
  failureLogs(): Array<Record<string, unknown>>;
  stop(): Promise<void>;
}

/** True for SQLITE_BUSY / SQLITE_LOCKED (and their extended codes) from node:sqlite. */
function isBusy(e: unknown): boolean {
  const err = e as { errcode?: number; message?: string };
  const primary = typeof err?.errcode === 'number' ? err.errcode & 0xff : -1;
  return primary === 5 || primary === 6 || /database is (locked|busy)/i.test(err?.message ?? '');
}

/**
 * busy_timeout covers most contention with the Worker's own writes, but not every case (for example a WAL read
 * snapshot that must be upgraded to a write). Retry the whole statement a few times before failing the test.
 */
function withBusyRetry<T>(fn: () => T, attempts = 20, delayMs = 100): T {
  for (let i = 1; ; i += 1) {
    try {
      return fn();
    } catch (e) {
      if (!isBusy(e) || i >= attempts) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    }
  }
}

/** Prints processor-level failures from execution_logs when the current test fails (they explain most flakes). */
export function reportFailureLogsOnFail(ctx: { onTestFailed: (fn: () => void) => void }, w: () => Worker | undefined): void {
  ctx.onTestFailed(() => {
    try {
      const rows = w()?.failureLogs() ?? [];
      if (rows.length > 0) console.error(`execution_logs failures:\n${JSON.stringify(rows, null, 2)}`);
    } catch (e) {
      console.error('could not read execution_logs', e);
    }
  });
}

function findSqlite(dir: string): string {
  const stack = [dir];
  while (stack.length > 0) {
    const d = stack.pop()!;
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) stack.push(p);
      else if (name.endsWith('.sqlite') && p.includes('D1')) return p;
    }
  }
  throw new Error('local D1 sqlite file not found');
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

let leadCounter = 0;

export async function startWorker(options: WorkerOptions = {}): Promise<Worker> {
  const persistDir = mkdtempSync(join(tmpdir(), 'funnel-it-'));
  const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };

  const mig = spawnSync(
    process.execPath,
    [wranglerBin, 'd1', 'migrations', 'apply', 'DB', '--local', '--config', wranglerConfig, '--persist-to', persistDir],
    { cwd: here, env, encoding: 'utf8' },
  );
  if (mig.status !== 0) throw new Error(`migration failed: ${mig.stdout}\n${mig.stderr}`);

  const port = await freePort();
  const inspector = await freePort();
  const vars: Record<string, string> = {
    ADMIN_TOKEN,
    DEDUPE_PEPPER: 'integration-pepper-not-a-secret',
    ...options.vars,
  };
  const varArgs = Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]);
  const child = spawn(
    process.execPath,
    [
      wranglerBin, 'dev', '--config', wranglerConfig, '--local', '--test-scheduled',
      '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(inspector),
      '--persist-to', persistDir, ...varArgs,
    ],
    { cwd: here, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout?.on('data', (d: Buffer) => (log += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (log += d.toString()));
  let exited = false;
  child.on('exit', () => (exited = true));

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90_000;
  for (;;) {
    if (exited) throw new Error(`wrangler dev exited early:\n${log.slice(-2000)}`);
    try {
      const r = await globalThis.fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(3_000) });
      if (r.ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) {
      killTree(child);
      throw new Error(`worker did not become ready:\n${log.slice(-2000)}`);
    }
    await sleep(500);
  }

  let db: DatabaseSync | null = null;
  const openDb = (): DatabaseSync => {
    if (!db) {
      db = new DatabaseSync(findSqlite(persistDir));
      db.exec('PRAGMA busy_timeout = 10000');
    }
    return db;
  };

  const request: Worker['request'] = (path, init = {}) =>
    globalThis.fetch(`${baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });

  const admin: Worker['admin'] = async (path, init = {}) => {
    const res = await request(`/api/admin${path}`, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${ADMIN_TOKEN}`, ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* csv or empty */
    }
    return { status: res.status, json };
  };

  const submitLead: Worker['submitLead'] = async (over = {}) => {
    leadCounter += 1;
    const email = over.email ?? `it-${randomUUID().slice(0, 10)}@example.com`;
    const body = {
      funnel_id: FUNNEL_ID,
      funnel_version: FUNNEL_VERSION,
      variant: 'default',
      start: { answer: 'yes', age_threshold: 40 },
      answers: happyWalk().map((s) => ({ question_id: s.id, value: s.value })),
      contact: { email, first_name: 'Ada', last_name: 'Example', phone: `(212) 555-${String(1000 + (leadCounter % 9000)).padStart(4, '0')}` },
      consents: [{ type: 'contact_tcpa', granted: true, text_version: currentConsent('contact_tcpa').version }],
      attribution: {},
      client: { started_at: new Date(Date.now() - 20_000).toISOString(), submitted_at: new Date().toISOString(), page_url: `${baseUrl}/` },
    };
    const res = await request('/api/leads', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...(over.ip ? { 'CF-Connecting-IP': over.ip } : {}) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* ignore */
    }
    let lead: Lead | null = null;
    if (res.status === 200) {
      const rows = openDb().prepare('SELECT id FROM leads WHERE email = ?').all(email) as Array<{ id: string }>;
      if (rows[0]) lead = { email, id: rows[0].id };
    }
    return { status: res.status, body: parsed, lead };
  };

  return {
    baseUrl,
    request,
    admin,
    submitLead,
    scheduled: (cron) => request(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(cron).replace(/%20/g, '+')}`),
    sql: <T = any>(query: string, ...params: Param[]): T[] =>
      withBusyRetry(() => {
        const stmt = openDb().prepare(query);
        if (/^\s*select/i.test(query)) return stmt.all(...params) as T[];
        stmt.run(...params);
        return [];
      }),
    failureLogs: () =>
      withBusyRetry(
        () =>
          openDb()
            .prepare(
              `SELECT id, kind, trigger_source, destination, outcome, error_code, message, created_at FROM execution_logs
               WHERE error_code IN ('record_failed', 'claim_failed', 'processor_failed') ORDER BY id`,
            )
            .all() as Array<Record<string, unknown>>,
      ),
    stop: async () => {
      try {
        (db as DatabaseSync | null)?.close();
      } catch {
        /* already closed */
      }
      killTree(child);
      await sleep(500);
      try {
        rmSync(persistDir, { recursive: true, force: true });
      } catch {
        /* Windows may hold the file a moment longer; the OS temp dir is cleaned later */
      }
    },
  };
}

/** Polls until `fn` returns a truthy value or the timeout passes. */
export async function waitUntil<T>(fn: () => Promise<T> | T, ms = 20_000, stepMs = 250): Promise<T> {
  const end = Date.now() + ms;
  let last: T = await fn();
  while (!last) {
    if (Date.now() > end) throw new Error('waitUntil timed out');
    await sleep(stepMs);
    last = await fn();
  }
  return last;
}
