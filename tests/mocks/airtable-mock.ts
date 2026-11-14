/**
 * Local stand-in for the Airtable REST API. Test use only: no real Airtable account or token is involved.
 *
 * Endpoints it imitates (shape taken from docs/API_SPEC.md section 6, NOT verified against live Airtable):
 *   PATCH  /v0/:base/:table             upsert up to 10 records (performUpsert.fieldsToMergeOn)
 *   DELETE /v0/:base/:table/:recordId   delete one record (erasure)
 * Control endpoints:
 *   GET  /__requests   every request received, oldest first
 *   GET  /__records    the records currently stored
 *   POST /__config     { mode?, times?, sequence?, recordCap?, timeoutMs?, applyBeforeTimeout? }
 *   POST /__reset      clear requests, records and configuration
 *
 * Modes: ok | rate_limit | monthly_limit | server_error | timeout | record_cap | unauthorized | unprocessable.
 * `times: n` makes the mode apply to the next n API calls and then fall back to ok.
 * `sequence: [...]` consumes one mode per API call, then falls back to ok.
 *
 * UNVERIFIED against live Airtable: the exact 429 body for the monthly limit, the record-cap error, and the
 * upsert response shape. They are isolated in the constants below so one edit corrects them.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { pathToFileURL } from 'node:url';

export const AIRTABLE_MOCK_MODES = [
  'ok',
  'rate_limit',
  'monthly_limit',
  'server_error',
  'timeout',
  'record_cap',
  'unauthorized',
  'unprocessable',
] as const;
export type AirtableMockMode = (typeof AIRTABLE_MOCK_MODES)[number];

/** Error bodies. UNVERIFIED wording; type names follow Airtable's documented error style. */
export const AIRTABLE_MOCK_ERRORS = {
  rate_limit: { type: 'RATE_LIMIT_REACHED', message: 'Rate limit reached. Retry after 30 seconds (mock).' },
  monthly_limit: { type: 'PUBLIC_API_BILLING_LIMIT_EXCEEDED', message: 'Monthly API call limit exceeded for this workspace (mock).' },
  server_error: { type: 'SERVICE_UNAVAILABLE', message: 'Mock server error' },
  record_cap: { type: 'INVALID_REQUEST_BODY', message: 'Base record limit reached (mock).' },
  unauthorized: { type: 'AUTHENTICATION_REQUIRED', message: 'Authentication required (mock).' },
  unprocessable: { type: 'INVALID_VALUE_FOR_COLUMN', message: 'Field value is invalid (mock).' },
  bad_body: { type: 'INVALID_REQUEST_BODY', message: 'Invalid request body (mock).' },
} as const;

export const AIRTABLE_MOCK_MAX_RECORDS_PER_REQUEST = 10;

export interface RecordedRequest {
  seq: number;
  at: string;
  method: string;
  path: string;
  headers: Record<string, string>;
  /** Parsed JSON body, or the raw text when it was not JSON. */
  body: unknown;
  /** Mode applied to this request. */
  mode: AirtableMockMode;
  /** Status sent, or 0 when the mock never answered (timeout mode). */
  status: number;
}

export interface MockRecord {
  id: string;
  createdTime: string;
  fields: Record<string, unknown>;
}

export interface AirtableMockConfig {
  mode?: AirtableMockMode;
  times?: number;
  sequence?: AirtableMockMode[];
  /** Maximum number of records the "base" accepts. Reaching it makes new creations fail in record_cap style. */
  recordCap?: number | null;
  /** How long timeout mode holds the connection open. Default 30000. */
  timeoutMs?: number;
  /** In timeout mode: store the records first, then never answer (write applied, response lost). */
  applyBeforeTimeout?: boolean;
}

interface MockState {
  requests: RecordedRequest[];
  records: Map<string, MockRecord>;
  byLeadId: Map<string, string>;
  seq: number;
  recordCounter: number;
  mode: AirtableMockMode;
  times: number | null;
  sequence: AirtableMockMode[];
  recordCap: number | null;
  timeoutMs: number;
  applyBeforeTimeout: boolean;
}

function freshState(): MockState {
  return {
    requests: [],
    records: new Map(),
    byLeadId: new Map(),
    seq: 0,
    recordCounter: 0,
    mode: 'ok',
    times: null,
    sequence: [],
    recordCap: null,
    timeoutMs: 30_000,
    applyBeforeTimeout: false,
  };
}

function isMode(value: unknown): value is AirtableMockMode {
  return typeof value === 'string' && (AIRTABLE_MOCK_MODES as readonly string[]).includes(value);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers });
  res.end(payload);
}

function safeHeaders(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    const text = Array.isArray(value) ? value.join(', ') : value;
    // Never keep a credential, even a fake one.
    out[name] = name === 'authorization' ? (text.startsWith('Bearer ') ? 'Bearer [redacted]' : '[redacted]') : text;
  }
  return out;
}

export interface AirtableMock {
  readonly port: number;
  readonly url: string;
  stop(): Promise<void>;
}

export interface AirtableMockOptions {
  /** 0 picks a free port. */
  port?: number;
  host?: string;
}

export async function startAirtableMock(options: AirtableMockOptions = {}): Promise<AirtableMock> {
  const host = options.host ?? '127.0.0.1';
  let state = freshState();
  const sockets = new Set<Socket>();
  const timers = new Set<NodeJS.Timeout>();

  function nextMode(): AirtableMockMode {
    const queued = state.sequence.shift();
    if (queued !== undefined) return queued;
    if (state.times !== null) {
      if (state.times <= 0) return 'ok';
      state.times -= 1;
      const mode = state.mode;
      if (state.times === 0) {
        state.mode = 'ok';
        state.times = null;
      }
      return mode;
    }
    return state.mode;
  }

  function applyUpsert(body: Record<string, unknown>): { created: string[]; updated: string[]; records: MockRecord[] } | { error: keyof typeof AIRTABLE_MOCK_ERRORS } {
    const upsert = body.performUpsert as { fieldsToMergeOn?: unknown } | undefined;
    const records = body.records;
    if (!Array.isArray(records) || records.length === 0 || records.length > AIRTABLE_MOCK_MAX_RECORDS_PER_REQUEST) {
      return { error: 'bad_body' };
    }
    const mergeOn = upsert?.fieldsToMergeOn;
    if (!Array.isArray(mergeOn) || mergeOn.length !== 1 || mergeOn[0] !== 'lead_id') return { error: 'bad_body' };
    for (const r of records) {
      const fields = (r as { fields?: unknown }).fields;
      if (typeof fields !== 'object' || fields === null || typeof (fields as Record<string, unknown>).lead_id !== 'string') {
        return { error: 'bad_body' };
      }
    }
    const created: string[] = [];
    const updated: string[] = [];
    const touched: MockRecord[] = [];
    for (const r of records as Array<{ fields: Record<string, unknown> }>) {
      const leadId = r.fields.lead_id as string;
      const existingId = state.byLeadId.get(leadId);
      if (existingId !== undefined) {
        const existing = state.records.get(existingId)!;
        existing.fields = { ...existing.fields, ...r.fields };
        updated.push(existing.id);
        touched.push(existing);
      } else {
        if (state.recordCap !== null && state.records.size >= state.recordCap) {
          return { error: 'record_cap' };
        }
        state.recordCounter += 1;
        const id = `recMOCK${String(state.recordCounter).padStart(8, '0')}`;
        const rec: MockRecord = { id, createdTime: new Date().toISOString(), fields: { ...r.fields } };
        state.records.set(id, rec);
        state.byLeadId.set(leadId, id);
        created.push(id);
        touched.push(rec);
      }
    }
    return { created, updated, records: touched };
  }

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: { type: 'MOCK_INTERNAL', message: 'mock failure' } });
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://mock.local');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    // ---- control plane ----
    if (path === '/__requests' && method === 'GET') return sendJson(res, 200, state.requests);
    if (path === '/__records' && method === 'GET') return sendJson(res, 200, [...state.records.values()]);
    if (path === '/__reset' && method === 'POST') {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      state = freshState();
      return sendJson(res, 200, { ok: true });
    }
    if (path === '/__config' && method === 'POST') {
      const cfg = parseJson(await readBody(req)) as AirtableMockConfig | null;
      if (cfg === null || typeof cfg !== 'object') return sendJson(res, 400, { ok: false, error: 'JSON object required' });
      if (cfg.mode !== undefined) {
        if (!isMode(cfg.mode)) return sendJson(res, 400, { ok: false, error: 'unknown mode' });
        state.mode = cfg.mode;
        state.times = typeof cfg.times === 'number' ? cfg.times : null;
      }
      if (cfg.sequence !== undefined) {
        if (!Array.isArray(cfg.sequence) || !cfg.sequence.every(isMode)) return sendJson(res, 400, { ok: false, error: 'bad sequence' });
        state.sequence = [...cfg.sequence];
      }
      if (cfg.recordCap !== undefined) state.recordCap = cfg.recordCap;
      if (typeof cfg.timeoutMs === 'number') state.timeoutMs = cfg.timeoutMs;
      if (typeof cfg.applyBeforeTimeout === 'boolean') state.applyBeforeTimeout = cfg.applyBeforeTimeout;
      return sendJson(res, 200, { ok: true });
    }

    // ---- Airtable API ----
    const rawBody = await readBody(req);
    const body = parseJson(rawBody);
    const mode = nextMode();
    state.seq += 1;
    const entry: RecordedRequest = {
      seq: state.seq,
      at: new Date().toISOString(),
      method,
      path,
      headers: safeHeaders(req),
      body,
      mode,
      status: 0,
    };
    state.requests.push(entry);
    const reply = (status: number, payload: unknown, headers: Record<string, string> = {}): void => {
      entry.status = status;
      sendJson(res, status, payload, headers);
    };

    const upsertMatch = /^\/v0\/([^/]+)\/([^/]+)$/.exec(path);
    const deleteMatch = /^\/v0\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path);
    const isUpsert = method === 'PATCH' && upsertMatch !== null;
    const isDelete = method === 'DELETE' && deleteMatch !== null;
    if (!isUpsert && !isDelete) {
      return reply(404, { error: { type: 'NOT_FOUND', message: 'Route not found (mock)' } });
    }

    const auth = req.headers.authorization;
    if (mode === 'unauthorized' || typeof auth !== 'string' || !auth.startsWith('Bearer ') || auth.length < 10) {
      return reply(401, { error: AIRTABLE_MOCK_ERRORS.unauthorized });
    }

    switch (mode) {
      case 'rate_limit':
        return reply(429, { error: AIRTABLE_MOCK_ERRORS.rate_limit }, { 'retry-after': '30' });
      case 'monthly_limit':
        return reply(429, { error: AIRTABLE_MOCK_ERRORS.monthly_limit });
      case 'server_error':
        return reply(500, { error: AIRTABLE_MOCK_ERRORS.server_error });
      case 'record_cap':
        return reply(422, { error: AIRTABLE_MOCK_ERRORS.record_cap });
      case 'unprocessable':
        return reply(422, { error: AIRTABLE_MOCK_ERRORS.unprocessable });
      case 'timeout': {
        if (isUpsert && state.applyBeforeTimeout && typeof body === 'object' && body !== null) {
          applyUpsert(body as Record<string, unknown>);
        }
        // Hold the connection without answering; the caller's own timeout must fire.
        const t = setTimeout(() => {
          timers.delete(t);
          if (!res.writableEnded) res.destroy();
        }, state.timeoutMs);
        timers.add(t);
        res.on('close', () => {
          clearTimeout(t);
          timers.delete(t);
        });
        return;
      }
      case 'ok':
        break;
    }

    if (isDelete) {
      const recordId = deleteMatch![3]!;
      const rec = state.records.get(recordId);
      if (!rec) return reply(404, { error: { type: 'MODEL_ID_NOT_FOUND', message: 'Record not found (mock)' } });
      state.records.delete(recordId);
      state.byLeadId.delete(rec.fields.lead_id as string);
      return reply(200, { id: recordId, deleted: true });
    }

    if (typeof body !== 'object' || body === null) return reply(422, { error: AIRTABLE_MOCK_ERRORS.bad_body });
    const result = applyUpsert(body as Record<string, unknown>);
    if ('error' in result) {
      return reply(422, { error: AIRTABLE_MOCK_ERRORS[result.error] });
    }
    return reply(200, {
      records: result.records.map((r) => ({ id: r.id, createdTime: r.createdTime, fields: r.fields })),
      createdRecords: result.created,
      updatedRecords: result.updated,
    });
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : (options.port ?? 0);

  return {
    port,
    url: `http://${host}:${port}`,
    stop: () =>
      new Promise<void>((resolve) => {
        for (const t of timers) clearTimeout(t);
        timers.clear();
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

// CLI: `node airtable-mock.ts --port 8789` (used by the Playwright webServer config).
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  const idx = process.argv.indexOf('--port');
  const port = idx >= 0 ? Number(process.argv[idx + 1]) : 8789;
  void startAirtableMock({ port }).then((m) => {
    console.warn(`airtable-mock listening on ${m.url}`);
  });
}
