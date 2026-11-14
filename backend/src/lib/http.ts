import { ERROR_CODES, MAX_PUBLIC_BODY_BYTES } from '@funnel/shared';
import type { ApiErrorResponse, ErrorCode } from '@funnel/shared';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from '../app';

/** One error envelope for every public endpoint (docs/API_SPEC.md section 1). Never put user input in `message`. */
export function errorResponse(
  c: Context<AppEnv>,
  code: ErrorCode,
  message: string,
  fields?: Record<string, string>,
  headers?: Record<string, string>,
): Response {
  const body: ApiErrorResponse = {
    ok: false,
    error: fields && Object.keys(fields).length > 0 ? { code, message, fields } : { code, message },
    request_id: c.get('requestId'),
  };
  const res = c.json(body, ERROR_CODES[code] as ContentfulStatusCode);
  res.headers.set('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers ?? {})) res.headers.set(k, v);
  return res;
}

export type BodyResult =
  | { ok: true; value: unknown }
  | { ok: false; response: Response };

/** Content-type check, body size cap (also for chunked bodies without Content-Length), JSON parse. */
export async function readJsonBody(c: Context<AppEnv>, maxBytes: number = MAX_PUBLIC_BODY_BYTES): Promise<BodyResult> {
  const contentType = (c.req.header('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') {
    return { ok: false, response: errorResponse(c, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json') };
  }
  const tooLarge = (): BodyResult => ({ ok: false, response: errorResponse(c, 'PAYLOAD_TOO_LARGE', 'Request body is too large') });

  const declared = Number(c.req.header('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return tooLarge();

  const stream = c.req.raw.body;
  let text = '';
  if (stream) {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return tooLarge();
      }
      chunks.push(value);
    }
    const all = new Uint8Array(total);
    let offset = 0;
    for (const part of chunks) {
      all.set(part, offset);
      offset += part.byteLength;
    }
    text = new TextDecoder().decode(all);
  }

  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: errorResponse(c, 'INVALID_JSON', 'Request body is not valid JSON') };
  }
}

/**
 * Maps zod issues to `{ "contact.phone": "message" }`. Messages come from @funnel/shared or from zod's own
 * type messages; submitted values are never echoed (unknown keys are reported by name only).
 */
export function zodIssuesToFields(issues: ReadonlyArray<{ code: string; path: ReadonlyArray<PropertyKey>; message: string; keys?: string[] }>): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) {
    const base = issue.path.map(String).join('.');
    if (issue.code === 'unrecognized_keys' && Array.isArray(issue.keys)) {
      for (const key of issue.keys) fields[base ? `${base}.${key.slice(0, 40)}` : key.slice(0, 40)] = 'Unexpected field';
      continue;
    }
    const key = base || '_';
    if (!(key in fields)) fields[key] = issue.message;
  }
  return fields;
}
