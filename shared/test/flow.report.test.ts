import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EMAIL_STEP, QUESTIONS, QUESTION_IDS, getQuestion, isQuestionId } from '../src/index';
import type { NextTarget, QuestionId } from '../src/index';

/**
 * Cross-check of the flow data against the question inventory table in
 * docs/reverse-engineering/REPORT.md. The table is parsed from the markdown at test
 * time, so the test fails if either the report or the flow data drifts.
 */

interface ReportRow {
  readonly order: number;
  readonly id: string;
  readonly question: string;
  readonly options: string;
  readonly next: string;
}

const REPORT_PATH = fileURLToPath(new URL('../../docs/reverse-engineering/REPORT.md', import.meta.url));

function parseReportTable(): ReportRow[] {
  const lines = readFileSync(REPORT_PATH, 'utf8').split(/\r?\n/);
  const start = lines.findIndex((l) => /^\|\s*#\s*\|\s*id\s*\|/.test(l));
  if (start < 0) throw new Error('Question inventory table not found in REPORT.md');
  const rows: ReportRow[] = [];
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    rows.push({
      order: Number(cells[0]),
      id: cells[1] ?? '',
      question: cells[2] ?? '',
      options: cells[3] ?? '',
      next: cells[4] ?? '',
    });
  }
  return rows;
}

/** How many options the report's (abbreviated) Options cell describes. */
function reportOptionCount(cell: string): number {
  const firms = /^(\d+) named firms \/ Other-None$/.exec(cell);
  if (firms) return Number(firms[1]) + 1;
  if (cell === 'May-December / Next year') return 8 + 1;
  return cell.split(' / ').length;
}

/** Every step id the report's Next cell mentions. */
function reportNextTargets(cell: string): Set<NextTarget> {
  const targets = new Set<NextTarget>();
  // Longest ids first so "attorneyfirm" is not read as "attorney".
  const ids = [...QUESTION_IDS].sort((a, b) => b.length - a.length);
  let rest = cell;
  for (const id of ids) {
    if (rest.includes(id)) {
      targets.add(id);
      rest = rest.split(id).join(' ');
    }
  }
  if (rest.includes('/email')) targets.add(EMAIL_STEP);
  return targets;
}

function flowNextTargets(id: QuestionId): Set<NextTarget> {
  const question = getQuestion(id);
  const all = new Set(question.options.map((o) => o.value));
  const targets = new Set<NextTarget>();
  let unmatched = new Set(all);
  for (const rule of question.next) {
    const covered = rule.answerIn ? rule.answerIn.filter((v) => unmatched.has(v)) : [...unmatched];
    if (covered.length === 0) continue; // unreachable fallback, e.g. page_sozf2w
    targets.add(rule.to);
    // A context rule may or may not fire, so its answers stay available for later rules.
    if (!rule.context) unmatched = new Set([...unmatched].filter((v) => !covered.includes(v)));
  }
  return targets;
}

const rows = parseReportTable();

describe('flow data vs REPORT.md question inventory', () => {
  it('report lists exactly 22 question rows, numbered 1..22', () => {
    expect(rows).toHaveLength(22);
    expect(rows.map((r) => r.order)).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
  });

  it('flow defines exactly the same ids in the same order', () => {
    expect(QUESTIONS.map((q) => q.id)).toEqual(rows.map((r) => r.id));
    expect([...QUESTION_IDS]).toEqual(rows.map((r) => r.id));
    expect(QUESTIONS.map((q) => q.order)).toEqual(rows.map((r) => r.order));
  });

  it.each(rows.map((r) => [r.order, r.id, r] as const))(
    'row %i (%s): option count and next targets match the report',
    (_order, id, row) => {
      expect(isQuestionId(id)).toBe(true);
      const question = getQuestion(id as QuestionId);
      expect(question.options).toHaveLength(reportOptionCount(row.options));
      expect([...flowNextTargets(question.id)].sort()).toEqual([...reportNextTargets(row.next)].sort());
    },
  );
});
