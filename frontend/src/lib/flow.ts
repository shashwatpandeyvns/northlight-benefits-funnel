import { EMAIL_STEP, FIRST_QUESTION_ID, getQuestion, isValidOption, resolveNext } from '@funnel/shared';
import type { AnswerMap, NextTarget, QuestionId } from '@funnel/shared';

export interface FlowWalk {
  /** Answered questions, in order. */
  readonly path: QuestionId[];
  /** Only the answers that lie on the path (stale ones dropped). */
  readonly answers: AnswerMap;
  /** The first unanswered target: a question id or the email step. */
  readonly next: NextTarget;
}

/** Follows the routing from the first question using the answers given so far. Tolerates bad data. */
export function walkAnswers(answers: AnswerMap): FlowWalk {
  const path: QuestionId[] = [];
  const seen: AnswerMap = {};
  let current: NextTarget = FIRST_QUESTION_ID;
  while (current !== EMAIL_STEP) {
    const value: string | undefined = answers[current];
    if (value === undefined || !isValidOption(current, value)) break;
    const target: NextTarget = resolveNext(current, value, seen);
    seen[current] = value;
    path.push(current);
    current = target;
  }
  return { path, answers: seen, next: current };
}

export function pathForTarget(target: NextTarget): string {
  return target === EMAIL_STEP ? '/email' : `/q/${getQuestion(target).order}`;
}
