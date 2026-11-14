import { FIRST_QUESTION_ID, QUESTIONS, getQuestion } from './questions';
import { EMAIL_STEP, QUESTION_IDS } from './types';
import type { AnswerInput, AnswerMap, FlowOption, NextTarget, QuestionId } from './types';

export function isQuestionId(value: unknown): value is QuestionId {
  return typeof value === 'string' && (QUESTION_IDS as readonly string[]).includes(value);
}

export function isValidOption(questionId: QuestionId, value: string): boolean {
  return getQuestion(questionId).options.some((o) => o.value === value);
}

export function getOption(questionId: QuestionId, value: string): FlowOption | undefined {
  return getQuestion(questionId).options.find((o) => o.value === value);
}

/**
 * Where does `questionId` lead when answered with `value`?
 * `earlier` holds the answers already given in this session (needed by context rules).
 * Throws on an unknown option, so callers validate first or catch.
 */
export function resolveNext(questionId: QuestionId, value: string, earlier: AnswerMap = {}): NextTarget {
  const question = getQuestion(questionId);
  if (!isValidOption(questionId, value)) {
    throw new Error(`Invalid option "${value}" for question "${questionId}"`);
  }
  for (const rule of question.next) {
    if (rule.answerIn && !rule.answerIn.includes(value)) continue;
    if (rule.context) {
      const contextOk = rule.context.every((c) => {
        const given = earlier[c.questionId];
        return given !== undefined && c.valueIn.includes(given);
      });
      if (!contextOk) continue;
    }
    return rule.to;
  }
  throw new Error(`Question "${questionId}" has no fallback routing case`);
}

export type AnswerPathErrorCode =
  | 'EMPTY'
  | 'UNKNOWN_QUESTION'
  | 'INVALID_OPTION'
  | 'UNEXPECTED_QUESTION'
  | 'INCOMPLETE'
  | 'EXTRA_ANSWERS';

export interface AnswerPathError {
  readonly code: AnswerPathErrorCode;
  /** Index into the submitted answers array (or its length for INCOMPLETE). */
  readonly index: number;
  readonly message: string;
}

export type AnswerPathResult =
  | { readonly ok: true; readonly path: readonly QuestionId[]; readonly answers: AnswerMap }
  | { readonly ok: false; readonly error: AnswerPathError };

/**
 * Server-side check that a submitted answer list is exactly one complete walk of the flow:
 * starts at the first question, every value is a real option, every next question is the one
 * the routing rules produce, and the walk ends at the email step with nothing left over.
 */
export function validateAnswerPath(answers: readonly AnswerInput[]): AnswerPathResult {
  if (answers.length === 0) {
    return { ok: false, error: { code: 'EMPTY', index: 0, message: 'No answers submitted' } };
  }
  const map: AnswerMap = {};
  const path: QuestionId[] = [];
  let expected: NextTarget = FIRST_QUESTION_ID;

  for (let i = 0; i < answers.length; i++) {
    const answer = answers[i]!;
    if (expected === EMAIL_STEP) {
      return {
        ok: false,
        error: { code: 'EXTRA_ANSWERS', index: i, message: 'Answers continue after the flow ended' },
      };
    }
    if (!isQuestionId(answer.question_id)) {
      return {
        ok: false,
        error: { code: 'UNKNOWN_QUESTION', index: i, message: 'Unknown question id' },
      };
    }
    if (answer.question_id !== expected) {
      return {
        ok: false,
        error: {
          code: 'UNEXPECTED_QUESTION',
          index: i,
          message: `Expected question "${expected}" at position ${i}`,
        },
      };
    }
    if (!isValidOption(answer.question_id, answer.value)) {
      return {
        ok: false,
        error: { code: 'INVALID_OPTION', index: i, message: `Invalid option for "${answer.question_id}"` },
      };
    }
    expected = resolveNext(answer.question_id, answer.value, map);
    map[answer.question_id] = answer.value;
    path.push(answer.question_id);
  }

  if (expected !== EMAIL_STEP) {
    return {
      ok: false,
      error: {
        code: 'INCOMPLETE',
        index: answers.length,
        message: `Flow not finished: question "${expected}" is unanswered`,
      },
    };
  }
  return { ok: true, path, answers: map };
}

/**
 * Progress bar value for a question, matching the reference: 15% on the first question,
 * 100% on the last, evenly spaced by inventory position (not by path position).
 */
export function progressPercent(questionId: QuestionId): number {
  const index = getQuestion(questionId).order - 1;
  return Math.round(15 + (85 * index) / (QUESTIONS.length - 1));
}

export interface LeadFlags {
  /** Visitor said an attorney or advocate already represents them. Kept as a lead, flagged for review. */
  readonly attorneyRepresented: boolean;
}

export function deriveLeadFlags(answers: AnswerMap): LeadFlags {
  return { attorneyRepresented: answers.attorney === 'yes' };
}

/**
 * Answers keyed by the reference's field names with the displayed label as value,
 * e.g. { PPR_receiving_ben: "Both SSD and SSI Benefits" }. For admin export only.
 * Never send this to Meta or any ad platform.
 */
export function toReferenceFields(answers: AnswerMap): Record<string, string> {
  const out: Record<string, string> = {};
  for (const question of QUESTIONS) {
    const value = answers[question.id];
    if (value === undefined) continue;
    const option = getOption(question.id, value);
    if (option) out[question.dataKey] = option.label;
  }
  return out;
}
