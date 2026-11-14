/**
 * Funnel flow definition types. The flow is DATA: no functions inside the
 * definition, so it can be serialized, diffed and tested row by row against
 * docs/reverse-engineering/REPORT.md.
 */

/** The 22 question screen ids, identical to the reference funnel's ids. */
export const QUESTION_IDS = [
  'receiving_ben',
  'page_sm72h5',
  'lastworked',
  'fiveyearwork',
  'page_lyensr',
  'outofwork',
  'conditionstart',
  'visit',
  'page_zbkz5e',
  'page_igxwft',
  'attorney',
  'attorneyfirm',
  'page_9rrpa3',
  'page_sozf2w',
  'page_reconstatus',
  'page_denialage',
  'page_doic6e',
  'page_ddujlp',
  'page_6dkfid',
  'page_1kwm6b',
  'page_uhs14w',
  'page_8w2qbu',
] as const;

export type QuestionId = (typeof QUESTION_IDS)[number];

/** Where a question can lead: another question, or the email step that ends the questionnaire. */
export const EMAIL_STEP = 'email' as const;
export type NextTarget = QuestionId | typeof EMAIL_STEP;

export interface FlowOption {
  /** Stable machine value. This is what the API accepts and D1 stores. */
  readonly value: string;
  /** Text shown to the visitor. */
  readonly label: string;
  /** Exact reference text, set only where we corrected a typo. */
  readonly referenceLabel?: string;
}

/** A condition on an answer given EARLIER in the same session. */
export interface ContextCondition {
  readonly questionId: QuestionId;
  readonly valueIn: readonly string[];
}

/**
 * One routing case. Cases are evaluated in order and the first match wins.
 * A case with no `answerIn` and no `context` always matches; every rule list ends with one.
 */
export interface NextCase {
  readonly answerIn?: readonly string[];
  readonly context?: readonly ContextCondition[];
  readonly to: NextTarget;
}

export interface FlowQuestion {
  readonly id: QuestionId;
  /** 1-based position in the reference inventory (REPORT.md row number). */
  readonly order: number;
  /** Field name the reference uses for this answer (its `dl_context` key). Used for exports. */
  readonly dataKey: string;
  readonly text: string;
  /** Exact reference text, set only where we corrected a typo. */
  readonly referenceText?: string;
  /** Secondary line under the question, where the reference has one. */
  readonly helpText?: string;
  readonly options: readonly FlowOption[];
  readonly next: readonly NextCase[];
}

export interface AnswerInput {
  readonly question_id: QuestionId;
  readonly value: string;
}

export type AnswerMap = Partial<Record<QuestionId, string>>;
