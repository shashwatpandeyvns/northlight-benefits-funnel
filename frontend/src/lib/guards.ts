import { EMAIL_STEP, QUESTIONS, normalizeEmail } from '@funnel/shared';
import type { QuestionId } from '@funnel/shared';
import { pathForTarget, walkAnswers } from './flow';
import type { AppState } from './store';

export type Route =
  | { kind: 'start' }
  | { kind: 'question'; id: QuestionId }
  | { kind: 'email' }
  | { kind: 'contact' }
  | { kind: 'result' }
  | { kind: 'legal'; page: 'privacy' | 'terms' }
  | { kind: 'unknown' };

export function parseRoute(path: string): Route {
  if (path === '/') return { kind: 'start' };
  if (path === '/email') return { kind: 'email' };
  if (path === '/contact') return { kind: 'contact' };
  if (path === '/result') return { kind: 'result' };
  if (path === '/privacy') return { kind: 'legal', page: 'privacy' };
  if (path === '/terms') return { kind: 'legal', page: 'terms' };
  const m = /^\/q\/(\d{1,2})$/.exec(path);
  if (m) {
    const q = QUESTIONS.find((x) => x.order === Number.parseInt(m[1]!, 10));
    if (q) return { kind: 'question', id: q.id };
  }
  return { kind: 'unknown' };
}

/** Returns where to send the visitor when the state does not lead to this route, else null. */
export function guardRedirect(route: Route, s: AppState): string | null {
  switch (route.kind) {
    case 'start':
    case 'legal':
      return null;
    case 'unknown':
      return '/';
    case 'result':
      return s.submitted ? null : '/';
    case 'question': {
      if (s.startAnswer === null) return '/';
      const w = walkAnswers(s.answers);
      return w.path.includes(route.id) || w.next === route.id ? null : '/';
    }
    case 'email': {
      if (s.startAnswer === null) return '/';
      return walkAnswers(s.answers).next === EMAIL_STEP ? null : '/';
    }
    case 'contact': {
      if (s.startAnswer === null) return '/';
      if (walkAnswers(s.answers).next !== EMAIL_STEP) return '/';
      // Answers are complete but the email (memory only, D-027) is gone, e.g. after a refresh:
      // send the visitor back to the email step so the answers are kept.
      return normalizeEmail(s.email).ok ? null : pathForTarget(EMAIL_STEP);
    }
  }
}
