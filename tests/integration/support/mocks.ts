/* eslint-disable @typescript-eslint/no-explicit-any -- mock control endpoints return untyped JSON */
/** Thin helpers over the Airtable mock's control endpoints (tests/mocks/airtable-mock.ts). */
import { startAirtableMock } from '../../mocks/airtable-mock';
import type { AirtableMock } from '../../mocks/airtable-mock';

export interface AirtableControl {
  readonly mock: AirtableMock;
  config(c: Record<string, unknown>): Promise<void>;
  reset(): Promise<void>;
  requests(): Promise<any[]>;
  records(): Promise<any[]>;
  /** Deletes a record directly on the mock (simulates someone deleting it in Airtable). */
  deleteRecord(base: string, table: string, id: string): Promise<number>;
}

export const AT_BASE = 'appINTEGRATION0001';
export const AT_TABLE = 'Leads';

export async function startAirtable(): Promise<AirtableControl> {
  const mock = await startAirtableMock({ port: 0 });
  const j = async (path: string, init?: RequestInit): Promise<any> => (await globalThis.fetch(`${mock.url}${path}`, init)).json();
  return {
    mock,
    config: async (c) => {
      await globalThis.fetch(`${mock.url}/__config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c) });
    },
    reset: async () => {
      await globalThis.fetch(`${mock.url}/__reset`, { method: 'POST' });
    },
    requests: () => j('/__requests'),
    records: () => j('/__records'),
    deleteRecord: async (base, table, id) => (await globalThis.fetch(`${mock.url}/v0/${base}/${table}/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer patINTEGRATIONtoken0001' } })).status,
  };
}

/** Vars that point the Worker at the Airtable mock. */
export function airtableVars(mock: AirtableMock, extra: Record<string, string> = {}): Record<string, string> {
  return {
    AIRTABLE_ENABLED: 'true',
    AIRTABLE_BASE_ID: AT_BASE,
    AIRTABLE_TABLE: AT_TABLE,
    AIRTABLE_TOKEN: 'patINTEGRATIONtoken0001',
    AIRTABLE_API_BASE: mock.url,
    ...extra,
  };
}
