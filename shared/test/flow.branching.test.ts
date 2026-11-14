import { describe, expect, it } from 'vitest';
import {
  EMAIL_STEP,
  FIRST_QUESTION_ID,
  QUESTIONS,
  deriveLeadFlags,
  getQuestion,
  progressPercent,
  resolveNext,
  toReferenceFields,
  validateAnswerPath,
} from '../src/index';
import type { AnswerInput, AnswerMap, NextTarget, QuestionId } from '../src/index';

/**
 * Explicit expectation for EVERY option of EVERY question: one block per row of the
 * REPORT.md inventory table, written with the labels the visitor sees (exact wording
 * and order from the raw capture / reference step table).
 *
 * [label, next] pairs. `ctx` rows override the context used for that row.
 */
type Row = readonly [label: string, next: NextTarget];

const EXPECTED: Record<QuestionId, readonly Row[]> = {
  // 1
  receiving_ben: [
    ['Social Security Disability (SSD) Benefits', 'page_sm72h5'],
    ['Supplemental Security Income (SSI) Benefits', 'page_sm72h5'],
    ['Both SSD and SSI Benefits', 'page_sm72h5'],
    ['I am not receiving any disability benefits (SSD or SSI)', 'page_sm72h5'],
  ],
  // 2
  page_sm72h5: [
    ['Not working', 'lastworked'],
    ['20 hours or less per week', 'fiveyearwork'],
    ['More than 20 hours per week', 'fiveyearwork'],
  ],
  // 3
  lastworked: [
    ['Within the last 4 months', 'fiveyearwork'],
    ['4 to 7 months ago', 'fiveyearwork'],
    ['7 to 12 months ago', 'fiveyearwork'],
    ['More than 12 months ago', 'fiveyearwork'],
  ],
  // 4
  fiveyearwork: [
    ['Less than 2 years', 'page_lyensr'],
    ['Between 2 and 4 years', 'page_lyensr'],
    ['Between 4 and 6 years', 'outofwork'],
    ['More than 6 years', 'outofwork'],
  ],
  // 5
  page_lyensr: [
    ['Less than $2000', 'outofwork'],
    ['More than $2000', 'outofwork'],
    ['Not Sure', 'outofwork'],
  ],
  // 6 (default context here: question 2 = "Not working"; other contexts tested below)
  outofwork: [
    ['Yes', 'conditionstart'],
    ['No', 'visit'],
  ],
  // 7
  conditionstart: [
    ['Within the last 6 months', 'visit'],
    ['6 to 12 months ago', 'visit'],
    ['More than 1 year ago', 'visit'],
    ["I'm not sure", 'visit'],
  ],
  // 8
  visit: [
    ['Yes', 'page_igxwft'],
    ['No', 'page_zbkz5e'],
  ],
  // 9
  page_zbkz5e: [
    ['Within last 12 months', 'page_igxwft'],
    ['More than 12 months ago', 'page_igxwft'],
    ["I haven't had one", 'page_igxwft'],
  ],
  // 10
  page_igxwft: [
    ['Yes', 'attorney'],
    ['No', 'page_1kwm6b'],
  ],
  // 11
  attorney: [
    ['Yes', 'attorneyfirm'],
    ['No', 'page_9rrpa3'],
  ],
  // 12
  attorneyfirm: [
    ['Trajector Disability', 'page_9rrpa3'],
    ['Premier Disability', 'page_9rrpa3'],
    ['Citizens Disability', 'page_9rrpa3'],
    ['Nyman Turkish PC', 'page_9rrpa3'],
    ['Allsup', 'page_9rrpa3'],
    ['Quikaid', 'page_9rrpa3'],
    ['Kirkendall Dwyer LLP', 'page_9rrpa3'],
    ['Newlin Disability', 'page_9rrpa3'],
    ['Other / None of the above', 'page_9rrpa3'],
  ],
  // 13
  page_9rrpa3: [
    ['Yes', 'page_sozf2w'],
    ['No', 'page_1kwm6b'],
  ],
  // 14
  page_sozf2w: [
    ['Waiting on first decision', 'page_ddujlp'],
    ['First decision was denied', 'page_denialage'],
    ['I requested reconsideration', 'page_reconstatus'],
    ['I requested a hearing', 'page_doic6e'],
  ],
  // 15
  page_reconstatus: [
    ['Got denied', 'page_denialage'],
    ['Pending', 'page_ddujlp'],
  ],
  // 16
  page_denialage: [
    ['Less than 45 days ago', 'page_1kwm6b'],
    ['More than 45 days ago', 'page_1kwm6b'],
  ],
  // 17
  page_doic6e: [
    ['Waiting to be scheduled', 'page_ddujlp'],
    ['A hearing is scheduled', 'page_6dkfid'],
    ['Hearing already happened - waiting on a decision', 'page_ddujlp'],
  ],
  // 18
  page_ddujlp: [
    ['Less than 3 Months', 'page_1kwm6b'],
    ['3 – 6 Months', 'page_1kwm6b'],
    ['6 – 9 Months', 'page_1kwm6b'],
    ['More than 9 Months', 'page_1kwm6b'],
  ],
  // 19
  page_6dkfid: [
    ['May', 'page_1kwm6b'],
    ['June', 'page_1kwm6b'],
    ['July', 'page_1kwm6b'],
    ['August', 'page_1kwm6b'],
    ['September', 'page_1kwm6b'],
    ['October', 'page_1kwm6b'],
    ['November', 'page_1kwm6b'],
    ['December', 'page_1kwm6b'],
    ['Next year (2027)', 'page_1kwm6b'],
  ],
  // 20 ("Non - Binary" in the reference; typo fixed)
  page_1kwm6b: [
    ['Male', 'page_uhs14w'],
    ['Female', 'page_uhs14w'],
    ['Non-Binary', 'page_uhs14w'],
    ['Prefer not to respond', 'page_uhs14w'],
  ],
  // 21
  page_uhs14w: [
    ['Under 40', 'page_8w2qbu'],
    ['40-49', 'page_8w2qbu'],
    ['50-54', 'page_8w2qbu'],
    ['55-63', 'page_8w2qbu'],
    ['64 or older', 'page_8w2qbu'],
  ],
  // 22
  page_8w2qbu: [
    ['Single', EMAIL_STEP],
    ['Married', EMAIL_STEP],
    ['Widowed', EMAIL_STEP],
    ['Divorced', EMAIL_STEP],
    ['Separated (Not receiving support)', EMAIL_STEP],
  ],
};

const NOT_WORKING: AnswerMap = { page_sm72h5: 'not_working' };

describe('branching table: every option of every question', () => {
  it('covers all 22 questions', () => {
    expect(Object.keys(EXPECTED)).toHaveLength(22);
    expect(Object.keys(EXPECTED).sort()).toEqual(QUESTIONS.map((q) => q.id).sort());
  });

  for (const question of QUESTIONS) {
    const expected = EXPECTED[question.id];

    it(`row ${question.order} (${question.id}): labels and order are identical`, () => {
      expect(question.options.map((o) => o.label)).toEqual(expected.map(([label]) => label));
    });

    it.each(expected.map(([label, next]) => [label, next] as const))(
      `row ${question.order} (${question.id}): "%s" -> %s`,
      (label, next) => {
        const option = question.options.find((o) => o.label === label);
        expect(option).toBeDefined();
        expect(resolveNext(question.id, option!.value, NOT_WORKING)).toBe(next);
      },
    );
  }
});

describe('row 6 (outofwork) depends on the answer to question 2', () => {
  it('"Yes" + "Not working" -> conditionstart (observed)', () => {
    expect(resolveNext('outofwork', 'yes', { page_sm72h5: 'not_working' })).toBe('conditionstart');
  });
  it.each(['lte_20_hours', 'gt_20_hours'])('"Yes" + question 2 = %s -> visit (from reference code)', (q2) => {
    expect(resolveNext('outofwork', 'yes', { page_sm72h5: q2 })).toBe('visit');
  });
  it.each(['not_working', 'lte_20_hours', 'gt_20_hours'])('"No" + question 2 = %s -> visit', (q2) => {
    expect(resolveNext('outofwork', 'no', { page_sm72h5: q2 })).toBe('visit');
  });
  it('"Yes" with no recorded question-2 answer -> visit', () => {
    expect(resolveNext('outofwork', 'yes', {})).toBe('visit');
  });
});

describe('flow data integrity', () => {
  it('starts at receiving_ben', () => {
    expect(FIRST_QUESTION_ID).toBe('receiving_ben');
  });

  it('option values are unique per question and are stable slugs', () => {
    for (const q of QUESTIONS) {
      const values = q.options.map((o) => o.value);
      expect(new Set(values).size).toBe(values.length);
      for (const v of values) expect(v).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('data keys (reference field names) are unique', () => {
    const keys = QUESTIONS.map((q) => q.dataKey);
    expect(new Set(keys).size).toBe(22);
  });

  it('every rule list ends with an unconditional fallback and only targets real steps', () => {
    for (const q of QUESTIONS) {
      const last = q.next[q.next.length - 1]!;
      expect(last.answerIn).toBeUndefined();
      expect(last.context).toBeUndefined();
      for (const rule of q.next) {
        if (rule.to !== EMAIL_STEP) expect(() => getQuestion(rule.to as QuestionId)).not.toThrow();
        for (const v of rule.answerIn ?? []) expect(q.options.map((o) => o.value)).toContain(v);
      }
    }
  });

  it('every transition moves forward in inventory order, so the flow cannot loop', () => {
    for (const q of QUESTIONS) {
      for (const rule of q.next) {
        if (rule.to === EMAIL_STEP) continue;
        expect(getQuestion(rule.to).order).toBeGreaterThan(q.order);
      }
    }
  });

  it('there is no disqualification exit: the only terminal target is the email step', () => {
    const targets = new Set(QUESTIONS.flatMap((q) => q.next.map((r) => r.to)));
    const nonQuestion = [...targets].filter((t) => !QUESTIONS.some((q) => q.id === t));
    expect(nonQuestion).toEqual([EMAIL_STEP]);
  });

  it('only the two typo fixes differ from the reference wording', () => {
    const changedQuestions = QUESTIONS.filter((q) => q.referenceText !== undefined).map((q) => q.id);
    const changedOptions = QUESTIONS.flatMap((q) =>
      q.options.filter((o) => o.referenceLabel !== undefined).map((o) => `${q.id}:${o.value}`),
    );
    expect(changedQuestions).toEqual(['page_ddujlp']);
    expect(changedOptions).toEqual(['page_1kwm6b:non_binary']);
    expect(getQuestion('page_ddujlp').referenceText).toBe("How long you've been waiting ?");
    expect(getQuestion('page_1kwm6b').options[2]!.referenceLabel).toBe('Non - Binary');
  });
});

/** Walks every reachable (question, question-2 answer) state. */
function explore(): { reachable: Set<QuestionId>; min: number; max: number; allEndAtEmail: boolean } {
  const reachable = new Set<QuestionId>();
  let allEndAtEmail = true;
  const memo = new Map<string, readonly [number, number]>();

  const lengths = (id: QuestionId, q2: string | undefined): readonly [number, number] => {
    const key = `${id}|${q2 ?? ''}`;
    const cached = memo.get(key);
    if (cached) return cached;
    reachable.add(id);
    let lo = Infinity;
    let hi = 0;
    for (const option of getQuestion(id).options) {
      const ctx: AnswerMap = q2 === undefined ? {} : { page_sm72h5: q2 };
      const next = resolveNext(id, option.value, ctx);
      const nextQ2 = id === 'page_sm72h5' ? option.value : q2;
      if (next === EMAIL_STEP) {
        lo = Math.min(lo, 1);
        hi = Math.max(hi, 1);
      } else {
        const [a, b] = lengths(next, nextQ2);
        lo = Math.min(lo, 1 + a);
        hi = Math.max(hi, 1 + b);
      }
    }
    if (!Number.isFinite(lo)) allEndAtEmail = false;
    const result = [lo, hi] as const;
    memo.set(key, result);
    return result;
  };

  const [min, max] = lengths(FIRST_QUESTION_ID, undefined);
  return { reachable, min, max, allEndAtEmail };
}

describe('whole-graph properties', () => {
  const result = explore();

  it('all 22 questions are reachable', () => {
    expect([...result.reachable].sort()).toEqual(QUESTIONS.map((q) => q.id).sort());
  });

  it('every path ends at the email step', () => {
    expect(result.allEndAtEmail).toBe(true);
  });

  it('shortest path is 9 questions, longest is 19', () => {
    expect(result.min).toBe(9);
    expect(result.max).toBe(19);
  });
});

/** Deterministic pseudo-random walk (mulberry32). */
function randomWalk(seed: number): AnswerInput[] {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const answers: AnswerInput[] = [];
  const map: AnswerMap = {};
  let current: NextTarget = FIRST_QUESTION_ID;
  while (current !== EMAIL_STEP) {
    const q = getQuestion(current);
    const option = q.options[Math.floor(rnd() * q.options.length)]!;
    answers.push({ question_id: q.id, value: option.value });
    const next = resolveNext(q.id, option.value, map);
    map[q.id] = option.value;
    current = next;
  }
  return answers;
}

describe('validateAnswerPath', () => {
  it('accepts 500 random complete walks', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const walk = randomWalk(seed);
      const result = validateAnswerPath(walk);
      expect(result.ok, `seed ${seed}`).toBe(true);
      expect(walk.length).toBeGreaterThanOrEqual(9);
      expect(walk.length).toBeLessThanOrEqual(19);
    }
  });

  // The 12-step journey walked on the reference on 2026-11-14 (raw capture journeyTrail).
  const observed: AnswerInput[] = [
    { question_id: 'receiving_ben', value: 'none' },
    { question_id: 'page_sm72h5', value: 'not_working' },
    { question_id: 'lastworked', value: 'gt_12_months' },
    { question_id: 'fiveyearwork', value: 'lt_2_years' },
    { question_id: 'page_lyensr', value: 'lt_2000' },
    { question_id: 'outofwork', value: 'yes' },
    { question_id: 'conditionstart', value: 'within_6_months' },
    { question_id: 'visit', value: 'yes' },
    { question_id: 'page_igxwft', value: 'no' },
    { question_id: 'page_1kwm6b', value: 'male' },
    { question_id: 'page_uhs14w', value: '50_54' },
    { question_id: 'page_8w2qbu', value: 'single' },
  ];

  it('accepts the journey observed on the reference and reproduces its submitted fields', () => {
    const result = validateAnswerPath(observed);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.path).toEqual(observed.map((a) => a.question_id));
    // Exactly the PPR_* fields the reference posted for this journey.
    expect(toReferenceFields(result.answers)).toEqual({
      PPR_receiving_ben: 'I am not receiving any disability benefits (SSD or SSI)',
      PPR_question_6kdqgg: 'Not working',
      PPR_lastWorked: 'More than 12 months ago',
      PPR_fiveyearwork: 'Less than 2 years',
      PPR_assets_new: 'Less than $2000',
      PPR_outofwork: 'Yes',
      PPR_conditionStart: 'Within the last 6 months',
      PPR_visit: 'Yes',
      PPR_pendingApl: 'No',
      PPR_optin_gender: 'Male',
      PPR_optin_age: '50-54',
      PPR_maritalStatus_new: 'Single',
    });
  });

  it('rejects an empty list', () => {
    const r = validateAnswerPath([]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('EMPTY');
  });

  it('rejects an option that does not exist', () => {
    const r = validateAnswerPath([{ question_id: 'receiving_ben', value: 'maybe' }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'INVALID_OPTION', index: 0 });
  });

  it('rejects a walk that does not start at the first question', () => {
    const r = validateAnswerPath(observed.slice(1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'UNEXPECTED_QUESTION', index: 0 });
  });

  it('rejects a skipped question', () => {
    const r = validateAnswerPath([...observed.slice(0, 2), ...observed.slice(3)]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'UNEXPECTED_QUESTION', index: 2 });
  });

  it('rejects a question the routing rules would not have shown', () => {
    // conditionstart is only shown when question 2 was "Not working".
    const walk: AnswerInput[] = [
      { question_id: 'receiving_ben', value: 'ssd' },
      { question_id: 'page_sm72h5', value: 'gt_20_hours' },
      { question_id: 'fiveyearwork', value: 'gt_6_years' },
      { question_id: 'outofwork', value: 'yes' },
      { question_id: 'conditionstart', value: 'not_sure' },
    ];
    const r = validateAnswerPath(walk);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'UNEXPECTED_QUESTION', index: 4 });
  });

  it('rejects an unfinished walk', () => {
    const r = validateAnswerPath(observed.slice(0, -1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'INCOMPLETE', index: 11 });
  });

  it('rejects answers after the flow ended', () => {
    const r = validateAnswerPath([...observed, { question_id: 'page_8w2qbu', value: 'single' }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'EXTRA_ANSWERS', index: 12 });
  });

  it('rejects an unknown question id', () => {
    const r = validateAnswerPath([{ question_id: 'nope' as QuestionId, value: 'yes' }]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('UNKNOWN_QUESTION');
  });
});

describe('attorney answer keeps the lead and flags it', () => {
  it('"Yes" continues to the firm question, then on through the flow', () => {
    expect(resolveNext('attorney', 'yes')).toBe('attorneyfirm');
    expect(resolveNext('attorneyfirm', 'allsup')).toBe('page_9rrpa3');
  });
  it('derives the flag from the answer', () => {
    expect(deriveLeadFlags({ attorney: 'yes' })).toEqual({ attorneyRepresented: true });
    expect(deriveLeadFlags({ attorney: 'no' })).toEqual({ attorneyRepresented: false });
    expect(deriveLeadFlags({})).toEqual({ attorneyRepresented: false });
  });
});

describe('progressPercent matches the values observed on the reference', () => {
  const observedProgress: Record<QuestionId, number> = {
    receiving_ben: 15,
    page_sm72h5: 19,
    lastworked: 23,
    fiveyearwork: 27,
    page_lyensr: 31,
    outofwork: 35,
    conditionstart: 39,
    visit: 43,
    page_zbkz5e: 47,
    page_igxwft: 51,
    attorney: 55,
    attorneyfirm: 60,
    page_9rrpa3: 64,
    page_sozf2w: 68,
    page_reconstatus: 72,
    page_denialage: 76,
    page_doic6e: 80,
    page_ddujlp: 84,
    page_6dkfid: 88,
    page_1kwm6b: 92,
    page_uhs14w: 96,
    page_8w2qbu: 100,
  };
  it.each(Object.entries(observedProgress))('%s -> %i%%', (id, percent) => {
    expect(progressPercent(id as QuestionId)).toBe(percent);
  });
});
