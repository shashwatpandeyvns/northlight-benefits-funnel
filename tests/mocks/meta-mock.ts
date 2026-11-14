/**
 * Local stand-in for the Meta Graph API Conversions endpoint. Test use only: no Meta account, pixel or token.
 *
 *   POST /:version/:pixelId/events   records the request; answers per configuration
 *   GET  /tr                         records a browser-pixel style beacon (used by E2E stubs)
 * Control endpoints:
 *   GET  /__requests   every request received, oldest first
 *   POST /__config     { status?, times?, sequence?, hang?, hangMs? }
 *   POST /__reset      clear requests and configuration
 *
 * `status` is the HTTP status to answer with (default 200). `times: n` applies it to the next n events calls,
 * then back to 200. `sequence: [500, 200]` consumes one status per call. `hang: true` never answers
 * (until `hangMs`, default 30000) to simulate a timeout.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { pathToFileURL } from 'node:url';

export interface MetaRecordedRequest {
  seq: number;
  at: string;
  method: string;
  path: string;
  /** Query string parameters. `access_token` is replaced by "[redacted]". */
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
  status: number;
}

export interface MetaMockConfig {
  status?: number;
  times?: number;
  sequence?: number[];
  hang?: boolean;
  hangMs?: number;
}

interface State {
  requests: MetaRecordedRequest[];
  seq: number;
  status: number;
  times: number | null;
  sequence: number[];
  hang: boolean;
  hangMs: number;
}

const fresh = (): State => ({ requests: [], seq: 0, status: 200, times: null, sequence: [], hang: false, hangMs: 30_000 });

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

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

const PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

export interface MetaMock {
  readonly port: number;
  readonly url: string;
  stop(): Promise<void>;
}

export async function startMetaMock(options: { port?: number; host?: string } = {}): Promise<MetaMock> {
  const host = options.host ?? '127.0.0.1';
  let state = fresh();
  const sockets = new Set<Socket>();
  const timers = new Set<NodeJS.Timeout>();

  function nextStatus(): number {
    const queued = state.sequence.shift();
    if (queued !== undefined) return queued;
    if (state.times !== null) {
      if (state.times <= 0) return 200;
      state.times -= 1;
      const s = state.status;
      if (state.times === 0) {
        state.status = 200;
        state.times = null;
      }
      return s;
    }
    return state.status;
  }

  function record(req: IncomingMessage, url: URL, body: unknown): MetaRecordedRequest {
    const query: Record<string, string> = {};
    for (const [k, v] of url.searchParams) query[k] = k === 'access_token' ? '[redacted]' : v;
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      const text = Array.isArray(value) ? value.join(', ') : value;
      headers[name] = name === 'authorization' ? '[redacted]' : text;
    }
    state.seq += 1;
    const entry: MetaRecordedRequest = {
      seq: state.seq,
      at: new Date().toISOString(),
      method: req.method ?? 'GET',
      path: url.pathname,
      query,
      headers,
      body,
      status: 0,
    };
    state.requests.push(entry);
    return entry;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://mock.local');
    const method = req.method ?? 'GET';

    if (url.pathname === '/__requests' && method === 'GET') return sendJson(res, 200, state.requests);
    if (url.pathname === '/__reset' && method === 'POST') {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      state = fresh();
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === '/__config' && method === 'POST') {
      const cfg = parseJson(await readBody(req)) as MetaMockConfig | null;
      if (cfg === null || typeof cfg !== 'object') return sendJson(res, 400, { ok: false, error: 'JSON object required' });
      if (cfg.status !== undefined) {
        if (!Number.isInteger(cfg.status) || cfg.status < 200 || cfg.status > 599) return sendJson(res, 400, { ok: false, error: 'bad status' });
        state.status = cfg.status;
        state.times = typeof cfg.times === 'number' ? cfg.times : null;
      }
      if (cfg.sequence !== undefined) {
        if (!Array.isArray(cfg.sequence) || !cfg.sequence.every((n) => Number.isInteger(n))) return sendJson(res, 400, { ok: false, error: 'bad sequence' });
        state.sequence = [...cfg.sequence];
      }
      if (typeof cfg.hang === 'boolean') state.hang = cfg.hang;
      if (typeof cfg.hangMs === 'number') state.hangMs = cfg.hangMs;
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/tr' && method === 'GET') {
      const entry = record(req, url, null);
      entry.status = 200;
      res.writeHead(200, { 'content-type': 'image/gif', 'content-length': PIXEL_GIF.length });
      res.end(PIXEL_GIF);
      return;
    }

    const body = parseJson(await readBody(req));
    const entry = record(req, url, body);
    if (method !== 'POST' || !/^\/v\d+\.\d+\/[^/]+\/events$/.test(url.pathname)) {
      entry.status = 404;
      return sendJson(res, 404, { error: { message: 'Unknown path (mock)', type: 'GraphMethodException', code: 100 } });
    }

    if (state.hang) {
      const t = setTimeout(() => {
        timers.delete(t);
        if (!res.writableEnded) res.destroy();
      }, state.hangMs);
      timers.add(t);
      res.on('close', () => {
        clearTimeout(t);
        timers.delete(t);
      });
      return;
    }

    const status = nextStatus();
    entry.status = status;
    if (status >= 200 && status < 300) {
      const events = typeof body === 'object' && body !== null && Array.isArray((body as { data?: unknown }).data) ? (body as { data: unknown[] }).data.length : 0;
      return sendJson(res, status, { events_received: events, messages: [], fbtrace_id: 'MOCKTRACE' });
    }
    return sendJson(res, status, { error: { message: `Mock error ${status}`, type: 'OAuthException', code: status === 400 ? 100 : 2, fbtrace_id: 'MOCKTRACE' } });
  }

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: { message: 'mock failure' } });
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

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

// CLI: `node meta-mock.ts --port 8788` (used by the Playwright webServer config).
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  const idx = process.argv.indexOf('--port');
  const port = idx >= 0 ? Number(process.argv[idx + 1]) : 8788;
  void startMetaMock({ port }).then((m) => {
    console.warn(`meta-mock listening on ${m.url}`);
  });
}
