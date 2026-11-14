/** Small helpers shared by the D1 repositories. No row data is ever logged from here. */

/** D1 allows 100 bound parameters per statement; stay below it. */
export const MAX_IN_PARAMS = 90;

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function placeholders(count: number): string {
  return new Array(count).fill('?').join(',');
}

export function clampLimit(limit: number, max = 200): number {
  if (!Number.isFinite(limit)) return 50;
  return Math.max(1, Math.min(max, Math.floor(limit)));
}

/** Opaque keyset cursor over (created_at DESC, id DESC). */
export function encodeCursor(createdAt: number, id: string): string {
  return btoa(`${createdAt}|${id}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor(cursor: string | null | undefined): { createdAt: number; id: string } | null {
  if (!cursor) return null;
  try {
    const padded = cursor.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const sep = raw.indexOf('|');
    if (sep < 1) return null;
    const createdAt = Number(raw.slice(0, sep));
    const id = raw.slice(sep + 1);
    if (!Number.isFinite(createdAt) || id.length === 0) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

/** UTC month of an epoch-ms timestamp as 'YYYY-MM'. */
export function utcPeriod(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** True when a D1 / SQLite error is a UNIQUE constraint violation. */
export function isUniqueViolation(err: unknown): boolean {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i++) {
    const text = cur instanceof Error ? cur.message : String(cur);
    if (/UNIQUE constraint failed/i.test(text)) return true;
    cur = cur instanceof Error ? (cur as Error & { cause?: unknown }).cause : undefined;
  }
  return false;
}

/** Keeps stored diagnostics short. Callers must already have scrubbed PII. */
export function truncate(text: string | null | undefined, max = 500): string | null {
  if (text === null || text === undefined) return null;
  return text.length > max ? text.slice(0, max) : text;
}
