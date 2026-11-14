import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Env } from '../src/env';

// Plain Node test with a hand-made D1 stub. Real D1 integration tests (Workers pool)
// belong to WP-B; this only proves the skeleton route and the error envelope.
function envWithDb(first: () => Promise<unknown>): Env {
  return { DB: { prepare: () => ({ first }) } } as unknown as Env;
}

describe('GET /api/health', () => {
  it('returns 200 with a request id when the database answers', async () => {
    const res = await createApp().request('/api/health', {}, envWithDb(async () => ({ 1: 1 })));
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);
    const body = (await res.json()) as { ok: boolean; version: string };
    expect(body.ok).toBe(true);
    expect(body.version).toBe('dev');
  });

  it('returns 503 STORAGE_UNAVAILABLE when the database read throws', async () => {
    const res = await createApp().request(
      '/api/health',
      {},
      envWithDb(async () => {
        throw new Error('d1 down');
      }),
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('STORAGE_UNAVAILABLE');
  });

  it('answers unknown API routes with the JSON error envelope', async () => {
    const res = await createApp().request('/api/nope', {}, envWithDb(async () => null));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('NOT_FOUND');
  });
});
