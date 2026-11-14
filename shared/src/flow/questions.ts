import type { FlowOption, FlowQuestion, QuestionId } from './types';

/**
 * The 22 question screens of the reference funnel, as data.
 *
 * Source of truth: docs/reverse-engineering/REPORT.md (question inventory table),
 * with exact wording, option order and field names spot-checked against the raw
 * capture and the reference bundle's own step table and router.
 *
 * Rules for editing this file:
 * - ids, option sets, option order and routing must stay identical to the reference.
 * - Only two wording changes exist, both typo fixes, each recorded in
 *   `referenceText` / `referenceLabel`.
 * - Option `value`s are stored in D1. Never rename one without a migration.
 */

const opt = (value: string, label: string, referenceLabel?: string): FlowOption =>
  referenceLabel === undefined ? { value, label } : { value, label, referenceLabel };

const YES_NO: readonly FlowOption[] = [opt('yes', 'Yes'), opt('no', 'No')];

export const QUESTIONS: readonly FlowQuestion[] = [
  {
    id: 'receiving_ben',
    order: 1,
    dataKey: 'PPR_receiving_ben',
    text: 'Which of the following disability benefits are you currently receiving?',
    options: [
      opt('ssd', 'Social Security Disability (SSD) Benefits'),
      opt('ssi', 'Supplemental Security Income (SSI) Benefits'),
      opt('both', 'Both SSD and SSI Benefits'),
      opt('none', 'I am not receiving any disability benefits (SSD or SSI)'),
    ],
    next: [{ to: 'page_sm72h5' }],
  },
  {
    id: 'page_sm72h5',
    order: 2,
    dataKey: 'PPR_question_6kdqgg',
    text: 'How many hours per week are you currently working?',
    options: [
      opt('not_working', 'Not working'),
      opt('lte_20_hours', '20 hours or less per week'),
      opt('gt_20_hours', 'More than 20 hours per week'),
    ],
    next: [{ answerIn: ['not_working'], to: 'lastworked' }, { to: 'fiveyearwork' }],
  },
  {
    id: 'lastworked',
    order: 3,
    dataKey: 'PPR_lastWorked',
    text: 'When did you last work?',
    options: [
      opt('within_4_months', 'Within the last 4 months'),
      opt('4_to_7_months', '4 to 7 months ago'),
      opt('7_to_12_months', '7 to 12 months ago'),
      opt('gt_12_months', 'More than 12 months ago'),
    ],
    next: [{ to: 'fiveyearwork' }],
  },
  {
    id: 'fiveyearwork',
    order: 4,
    dataKey: 'PPR_fiveyearwork',
    text: 'In the past 10 years, how many years have you been employed?',
    options: [
      opt('lt_2_years', 'Less than 2 years'),
      opt('2_to_4_years', 'Between 2 and 4 years'),
      opt('4_to_6_years', 'Between 4 and 6 years'),
      opt('gt_6_years', 'More than 6 years'),
    ],
    next: [{ answerIn: ['lt_2_years', '2_to_4_years'], to: 'page_lyensr' }, { to: 'outofwork' }],
  },
  {
    id: 'page_lyensr',
    order: 5,
    dataKey: 'PPR_assets_new',
    text: 'What is the total value of your assets? (Do not include house & car)',
    options: [
      opt('lt_2000', 'Less than $2000'),
      opt('gt_2000', 'More than $2000'),
      opt('not_sure', 'Not Sure'),
    ],
    next: [{ to: 'outofwork' }],
  },
  {
    id: 'outofwork',
    order: 6,
    dataKey: 'PPR_outofwork',
    text: 'Do you expect to be out of work for at least a year due to a disability?',
    options: YES_NO,
    // "Yes" leads to conditionstart only for visitors who answered "Not working" to question 2.
    // "Yes" with any other question-2 answer goes to visit (read from the reference router, not walked).
    next: [
      {
        answerIn: ['yes'],
        context: [{ questionId: 'page_sm72h5', valueIn: ['not_working'] }],
        to: 'conditionstart',
      },
      { to: 'visit' },
    ],
  },
  {
    id: 'conditionstart',
    order: 7,
    dataKey: 'PPR_conditionStart',
    text: 'When did your condition start keeping you from working?',
    helpText:
      'An approximate date is fine. This is when your health started keeping you from working, not date of diagnosis.',
    options: [
      opt('within_6_months', 'Within the last 6 months'),
      opt('6_to_12_months', '6 to 12 months ago'),
      opt('gt_1_year', 'More than 1 year ago'),
      opt('not_sure', "I'm not sure"),
    ],
    next: [{ to: 'visit' }],
  },
  {
    id: 'visit',
    order: 8,
    dataKey: 'PPR_visit',
    text: 'Are you currently seeing a doctor or taking prescribed medication for a disability?',
    options: YES_NO,
    next: [{ answerIn: ['yes'], to: 'page_igxwft' }, { to: 'page_zbkz5e' }],
  },
  {
    id: 'page_zbkz5e',
    order: 9,
    dataKey: 'PPR_visit_new',
    text: 'When was the last time you visited a doctor?',
    options: [
      opt('within_12_months', 'Within last 12 months'),
      opt('gt_12_months', 'More than 12 months ago'),
      opt('never', "I haven't had one"),
    ],
    next: [{ to: 'page_igxwft' }],
  },
  {
    id: 'page_igxwft',
    order: 10,
    dataKey: 'PPR_pendingApl',
    text: 'Do you have a pending application for Social Security Disability (SSD) benefits?',
    options: YES_NO,
    next: [{ answerIn: ['yes'], to: 'attorney' }, { to: 'page_1kwm6b' }],
  },
  {
    id: 'attorney',
    order: 11,
    dataKey: 'PPR_atty',
    text: 'Is an attorney or advocate currently representing you for this SSD application?',
    options: YES_NO,
    // "Yes" does NOT disqualify (user decision): the lead continues and is flagged.
    next: [{ answerIn: ['yes'], to: 'attorneyfirm' }, { to: 'page_9rrpa3' }],
  },
  {
    id: 'attorneyfirm',
    order: 12,
    dataKey: 'PPR_atty_firm',
    text: 'Which firm is currently helping you with your disability application?',
    options: [
      opt('trajector_disability', 'Trajector Disability'),
      opt('premier_disability', 'Premier Disability'),
      opt('citizens_disability', 'Citizens Disability'),
      opt('nyman_turkish_pc', 'Nyman Turkish PC'),
      opt('allsup', 'Allsup'),
      opt('quikaid', 'Quikaid'),
      opt('kirkendall_dwyer_llp', 'Kirkendall Dwyer LLP'),
      opt('newlin_disability', 'Newlin Disability'),
      opt('other_none', 'Other / None of the above'),
    ],
    next: [{ to: 'page_9rrpa3' }],
  },
  {
    id: 'page_9rrpa3',
    order: 13,
    dataKey: 'application_denied',
    text: 'Was your Disability application denied?',
    options: YES_NO,
    next: [{ answerIn: ['yes'], to: 'page_sozf2w' }, { to: 'page_1kwm6b' }],
  },
  {
    id: 'page_sozf2w',
    order: 14,
    dataKey: 'appeal_filed',
    text: 'Where are you in the process?',
    options: [
      opt('waiting_first_decision', 'Waiting on first decision'),
      opt('first_decision_denied', 'First decision was denied'),
      opt('requested_reconsideration', 'I requested reconsideration'),
      opt('requested_hearing', 'I requested a hearing'),
    ],
    next: [
      { answerIn: ['waiting_first_decision'], to: 'page_ddujlp' },
      { answerIn: ['first_decision_denied'], to: 'page_denialage' },
      { answerIn: ['requested_reconsideration'], to: 'page_reconstatus' },
      { answerIn: ['requested_hearing'], to: 'page_doic6e' },
      { to: 'page_1kwm6b' },
    ],
  },
  {
    id: 'page_reconstatus',
    order: 15,
    dataKey: 'reconsideration_status',
    text: "What's the status of your reconsideration?",
    options: [opt('denied', 'Got denied'), opt('pending', 'Pending')],
    next: [{ answerIn: ['denied'], to: 'page_denialage' }, { to: 'page_ddujlp' }],
  },
  {
    id: 'page_denialage',
    order: 16,
    dataKey: 'denial_age',
    text: 'About how long ago did you get the denial?',
    options: [opt('lt_45_days', 'Less than 45 days ago'), opt('gt_45_days', 'More than 45 days ago')],
    next: [{ to: 'page_1kwm6b' }],
  },
  {
    id: 'page_doic6e',
    order: 17,
    dataKey: 'hearing_status',
    text: "What's the current status of your hearing?",
    options: [
      opt('waiting_to_be_scheduled', 'Waiting to be scheduled'),
      opt('hearing_scheduled', 'A hearing is scheduled'),
      opt('hearing_held_awaiting_decision', 'Hearing already happened - waiting on a decision'),
    ],
    next: [{ answerIn: ['hearing_scheduled'], to: 'page_6dkfid' }, { to: 'page_ddujlp' }],
  },
  {
    id: 'page_ddujlp',
    order: 18,
    dataKey: 'waiting_period',
    text: 'How long have you been waiting?',
    referenceText: "How long you've been waiting ?",
    options: [
      opt('lt_3_months', 'Less than 3 Months'),
      opt('3_to_6_months', '3 – 6 Months'),
      opt('6_to_9_months', '6 – 9 Months'),
      opt('gt_9_months', 'More than 9 Months'),
    ],
    next: [{ to: 'page_1kwm6b' }],
  },
  {
    id: 'page_6dkfid',
    order: 19,
    dataKey: 'PPR_hearingScheduled',
    text: 'In which month is your hearing scheduled?',
    // Static list in the reference (observed 2026-11-14). Kept identical; see ASSUMPTIONS A-29.
    options: [
      opt('may', 'May'),
      opt('june', 'June'),
      opt('july', 'July'),
      opt('august', 'August'),
      opt('september', 'September'),
      opt('october', 'October'),
      opt('november', 'November'),
      opt('december', 'December'),
      opt('next_year', 'Next year (2027)'),
    ],
    next: [{ to: 'page_1kwm6b' }],
  },
  {
    id: 'page_1kwm6b',
    order: 20,
    dataKey: 'PPR_optin_gender',
    text: 'How do you identify your gender?',
    options: [
      opt('male', 'Male'),
      opt('female', 'Female'),
      opt('non_binary', 'Non-Binary', 'Non - Binary'),
      opt('prefer_not_to_respond', 'Prefer not to respond'),
    ],
    next: [{ to: 'page_uhs14w' }],
  },
  {
    id: 'page_uhs14w',
    order: 21,
    dataKey: 'PPR_optin_age',
    text: 'Please select the option below that represents your age range',
    options: [
      opt('under_40', 'Under 40'),
      opt('40_49', '40-49'),
      opt('50_54', '50-54'),
      opt('55_63', '55-63'),
      opt('64_plus', '64 or older'),
    ],
    next: [{ to: 'page_8w2qbu' }],
  },
  {
    id: 'page_8w2qbu',
    order: 22,
    dataKey: 'PPR_maritalStatus_new',
    text: 'What is your current marital status?',
    options: [
      opt('single', 'Single'),
      opt('married', 'Married'),
      opt('widowed', 'Widowed'),
      opt('divorced', 'Divorced'),
      opt('separated', 'Separated (Not receiving support)'),
    ],
    next: [{ to: 'email' }],
  },
];

export const FIRST_QUESTION_ID: QuestionId = 'receiving_ben';

const BY_ID: ReadonlyMap<QuestionId, FlowQuestion> = new Map(QUESTIONS.map((q) => [q.id, q]));

export function getQuestion(id: QuestionId): FlowQuestion {
  const q = BY_ID.get(id);
  if (!q) throw new Error(`Unknown question id: ${String(id)}`);
  return q;
}
