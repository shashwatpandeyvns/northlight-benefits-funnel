/**
 * Funnel walks generated from @funnel/shared (never retyped). A "walk" is one complete answer list from
 * `receiving_ben` to the email step, exactly what `validateAnswerPath` accepts.
 *
 * The number of distinct complete walks is large, so nothing here enumerates them all: coverage is computed
 * on a state graph (question + the earlier answers that routing rules look at).
 */
import { FIRST_QUESTION_ID, QUESTIONS, getQuestion, resolveNext, validateAnswerPath } from '@funnel/shared';
import type { AnswerMap, NextTarget, QuestionId } from '@funnel/shared';

export interface Step {
  readonly id: QuestionId;
  readonly value: string;
}
export type Walk = readonly Step[];

/** Questions whose answers some routing rule reads as context (today: question 2). */
const CONTEXT_QUESTIONS: readonly QuestionId[] = [
  ...new Set(QUESTIONS.flatMap((q) => q.next.flatMap((r) => (r.context ?? []).map((c) => c.questionId)))),
];

function contextOf(id: QuestionId): QuestionId[] {
  const ids = new Set<QuestionId>();
  for (const rule of getQuestion(id).next) for (const c of rule.context ?? []) ids.add(c.questionId);
  return [...ids];
}

function edgeKey(step: Step, next: NextTarget, answers: AnswerMap): string {
  const ctx = contextOf(step.id)
    .map((q) => `${q}=${answers[q] ?? '-'}`)
    .join(',');
  return `${step.id}=${step.value}${ctx ? `[${ctx}]` : ''}->${next}`;
}

/** Routing edges a walk exercises: question + chosen option -> next target, plus relevant earlier answers. */
export function edgesOf(walk: Walk): string[] {
  const answers: AnswerMap = {};
  const edges: string[] = [];
  for (const step of walk) {
    const next = resolveNext(step.id, step.value, answers);
    edges.push(edgeKey(step, next, answers));
    answers[step.id] = step.value;
  }
  return edges;
}

interface Node {
  readonly id: QuestionId;
  readonly ctx: AnswerMap;
  /** Shortest walk from the first question to (but excluding) this node's own answer. */
  readonly prefix: Walk;
}

const stateKey = (id: QuestionId, ctx: AnswerMap): string => `${id}|${CONTEXT_QUESTIONS.map((q) => ctx[q] ?? '-').join(',')}`;

function nextCtx(ctx: AnswerMap, step: Step): AnswerMap {
  return CONTEXT_QUESTIONS.includes(step.id) ? { ...ctx, [step.id]: step.value } : ctx;
}

interface Transition {
  readonly from: Node;
  readonly step: Step;
  readonly next: NextTarget;
  readonly key: string;
}

/** Breadth-first exploration of the state graph. Returns every transition and the shortest prefix per state. */
function explore(): { transitions: Transition[]; nodes: Map<string, Node> } {
  const nodes = new Map<string, Node>();
  const transitions: Transition[] = [];
  const start: Node = { id: FIRST_QUESTION_ID, ctx: {}, prefix: [] };
  nodes.set(stateKey(start.id, start.ctx), start);
  const queue: Node[] = [start];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const option of getQuestion(node.id).options) {
      const step: Step = { id: node.id, value: option.value };
      // Context rules only read CONTEXT_QUESTIONS, so node.ctx is a faithful stand-in for the full answer map.
      const next = resolveNext(node.id, option.value, node.ctx);
      transitions.push({ from: node, step, next, key: edgeKey(step, next, node.ctx) });
      if (next === 'email') continue;
      const ctx = nextCtx(node.ctx, step);
      const k = stateKey(next, ctx);
      if (!nodes.has(k)) {
        const child: Node = { id: next, ctx, prefix: [...node.prefix, step] };
        nodes.set(k, child);
        queue.push(child);
      }
    }
  }
  return { transitions, nodes };
}

/** Shortest list of steps that takes `from` to the email step. */
function shortestSuffix(from: Node): Step[] {
  const seen = new Set<string>([stateKey(from.id, from.ctx)]);
  const queue: Array<{ id: QuestionId; ctx: AnswerMap; steps: Step[] }> = [{ id: from.id, ctx: from.ctx, steps: [] }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const option of getQuestion(cur.id).options) {
      const step: Step = { id: cur.id, value: option.value };
      const next = resolveNext(cur.id, option.value, cur.ctx);
      if (next === 'email') return [...cur.steps, step];
      const ctx = nextCtx(cur.ctx, step);
      const k = stateKey(next, ctx);
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push({ id: next, ctx, steps: [...cur.steps, step] });
    }
  }
  throw new Error('no route to the email step');
}

/** Every routing edge that exists in the flow. */
export function allEdges(): Set<string> {
  return new Set(explore().transitions.map((t) => t.key));
}

export interface CoveringWalk {
  readonly walk: Walk;
  /** Edges this walk was added for (not covered by an earlier walk). */
  readonly newEdges: readonly string[];
}

/** A small set of complete walks that exercises every routing edge and every option at least once. */
export function coveringWalks(): CoveringWalk[] {
  const { transitions, nodes } = explore();
  const candidates: Walk[] = transitions.map((t) => {
    const tail: Step[] =
      t.next === 'email' ? [] : shortestSuffix(nodes.get(stateKey(t.next, nextCtx(t.from.ctx, t.step)))!);
    return [...t.from.prefix, t.step, ...tail];
  });
  // Longer walks first: they cover more edges, so fewer walks are needed.
  candidates.sort((x, y) => y.length - x.length);
  const remaining = allEdges();
  const picked: CoveringWalk[] = [];
  while (remaining.size > 0) {
    let best: Walk | null = null;
    let bestFresh: string[] = [];
    for (const walk of candidates) {
      const fresh = [...new Set(edgesOf(walk))].filter((e) => remaining.has(e));
      if (fresh.length > bestFresh.length) {
        best = walk;
        bestFresh = fresh;
      }
    }
    if (best === null) break;
    for (const e of bestFresh) remaining.delete(e);
    picked.push({ walk: best, newEdges: bestFresh });
  }
  return picked;
}

export function isValidWalk(walk: Walk): boolean {
  return validateAnswerPath(walk.map((s) => ({ question_id: s.id, value: s.value }))).ok;
}

/** Depth-first search for a complete walk whose final answer map satisfies `predicate`. */
export function findWalk(predicate: (answers: AnswerMap) => boolean): Walk {
  const visit = (id: QuestionId, taken: Step[], answers: AnswerMap): Walk | null => {
    for (const option of getQuestion(id).options) {
      const step: Step = { id, value: option.value };
      const next = resolveNext(id, option.value, answers);
      const nextAnswers = { ...answers, [id]: option.value };
      const nextTaken = [...taken, step];
      if (next === 'email') {
        if (predicate(nextAnswers)) return nextTaken;
      } else {
        const found = visit(next, nextTaken, nextAnswers);
        if (found) return found;
      }
    }
    return null;
  };
  const result = visit(FIRST_QUESTION_ID, [], {});
  if (!result) throw new Error('no walk matches the predicate');
  return result;
}

/** The walk with the fewest screens. */
export function shortestWalk(): Walk {
  return shortestSuffix({ id: FIRST_QUESTION_ID, ctx: {}, prefix: [] });
}

/** Happy-path walk: question 2 = not working (so question 3 and the question-6 context rule apply), then a pending application without an attorney. */
export function happyWalk(): Walk {
  return findWalk((a) => a.page_sm72h5 === 'not_working' && a.outofwork === 'yes' && a.attorney === 'no');
}

export function questionOrder(id: QuestionId): number {
  return QUESTIONS.find((q) => q.id === id)!.order;
}
