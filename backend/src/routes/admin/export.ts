import { QUESTIONS, START_QUESTION_KEY, toReferenceFields } from '@funnel/shared';
import type { AnswerMap } from '@funnel/shared';
import type { LeadDetail, LeadRow, Repositories } from '../../db/types';
import type { Cell } from './csv';

/** Hard cap so one export cannot run away. The response says when it was cut. */
export const MAX_EXPORT_ROWS = 10_000;
const PAGE = 200;

export interface ExportOptions {
  from?: number;
  to?: number;
  includeAnswers: boolean;
  includeConsents: boolean;
  /** UTM parameters, click ids, landing URL and referrer from the `attribution` table. */
  includeAttribution?: boolean;
}

export type ExportRecord = Record<string, Cell>;

const BASE_COLUMNS = [
  'lead_id',
  'created_at',
  'funnel_id',
  'funnel_version',
  'variant',
  'attorney_represented',
  'first_name',
  'last_name',
  'email',
  'phone_e164',
  'duplicate_count',
] as const;

const CONSENT_COLUMNS = ['consent_type', 'consent_text_version', 'consent_granted', 'consent_granted_at'] as const;

/** Attribution columns (opt-in). Visitor-controlled text: the CSV writer neutralizes formula prefixes like any other cell. */
export const ATTRIBUTION_COLUMNS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'fbclid',
  'gclid',
  'landing_url',
  'referrer',
] as const;

export function exportColumns(opts: Pick<ExportOptions, 'includeAnswers' | 'includeConsents' | 'includeAttribution'>): string[] {
  const cols: string[] = [...BASE_COLUMNS];
  if (opts.includeAnswers) cols.push(START_QUESTION_KEY, ...QUESTIONS.map((q) => q.dataKey));
  if (opts.includeConsents) cols.push(...CONSENT_COLUMNS);
  if (opts.includeAttribution) cols.push(...ATTRIBUTION_COLUMNS);
  return cols;
}

function iso(ms: number | null): string {
  return ms === null ? '' : new Date(ms).toISOString();
}

function buildRecord(lead: LeadRow, detail: LeadDetail | null, opts: ExportOptions): ExportRecord {
  const rec: ExportRecord = {
    lead_id: lead.id,
    created_at: iso(lead.created_at),
    funnel_id: lead.funnel_id,
    funnel_version: lead.funnel_version,
    variant: lead.variant,
    attorney_represented: lead.attorney_represented,
    first_name: lead.first_name,
    last_name: lead.last_name,
    email: lead.email,
    phone_e164: lead.phone_e164,
    duplicate_count: lead.duplicate_count,
  };
  if (opts.includeAnswers) {
    const map: Record<string, string> = {};
    let start: string | null = null;
    for (const a of detail?.answers ?? []) {
      if (a.question_key === START_QUESTION_KEY) start = a.answer_value;
      else map[a.question_key] = a.answer_value;
    }
    rec[START_QUESTION_KEY] = start;
    Object.assign(rec, toReferenceFields(map as AnswerMap));
  }
  if (opts.includeConsents) {
    const consents = detail?.consents ?? [];
    rec.consent_type = consents.map((c) => c.consent_type).join(';');
    rec.consent_text_version = consents.map((c) => c.text_version).join(';');
    rec.consent_granted = consents.map((c) => (c.granted ? '1' : '0')).join(';');
    rec.consent_granted_at = consents.map((c) => iso(c.granted_at)).join(';');
  }
  if (opts.includeAttribution) {
    const a = detail?.attribution ?? null;
    for (const col of ATTRIBUTION_COLUMNS) rec[col] = a ? a[col] : null;
  }
  return rec;
}

/** Reads D1 only (repositories). Never touches Airtable, so it works while Airtable is off or paused. */
export async function collectExport(
  repos: Repositories,
  opts: ExportOptions,
): Promise<{ records: ExportRecord[]; truncated: boolean }> {
  const records: ExportRecord[] = [];
  let cursor: string | null = null;
  let truncated = false;
  for (;;) {
    const page = await repos.leadReads.listLeads({ from: opts.from, to: opts.to, limit: PAGE, cursor });
    for (const lead of page.items) {
      if (records.length >= MAX_EXPORT_ROWS) {
        truncated = true;
        break;
      }
      const detail = opts.includeAnswers || opts.includeConsents || opts.includeAttribution ? await repos.leadReads.getLeadDetail(lead.id) : null;
      records.push(buildRecord(lead, detail, opts));
    }
    if (truncated || page.next_cursor === null) break;
    cursor = page.next_cursor;
  }
  return { records, truncated };
}
