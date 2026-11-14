import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { QUESTIONS, progressPercent, resolveNext } from '@funnel/shared';
import type { FlowOption, QuestionId } from '@funnel/shared';
import { uiConfig } from '../lib/config';
import { track } from '../lib/events';
import { pathForTarget, walkAnswers } from '../lib/flow';
import { goBack, navigate } from '../lib/router';
import { getState, setAnswer, useAppState } from '../lib/store';
import { Icon } from '../components/icons';
import { BackButton, Shell, TrustLine, headingClass, motivation, useHeadingFocus } from '../components/ui';

/** Shown percent never drops below the previous answered question's, so it cannot move backwards going forward. */
export function questionProgress(id: QuestionId, path: readonly QuestionId[]): number {
  const idx = path.indexOf(id);
  const before = idx === -1 ? path : path.slice(0, idx);
  return Math.max(progressPercent(id), ...before.map(progressPercent));
}

/** Arrow keys, Home and End move focus between the option buttons of a group. */
function rovingFocus(e: KeyboardEvent<HTMLDivElement>) {
  const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  let next: number;
  if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = buttons.length - 1;
  else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = at === -1 ? 0 : (at + 1) % buttons.length;
  else next = at <= 0 ? buttons.length - 1 : at - 1;
  e.preventDefault();
  buttons[next]?.focus();
}

function OptionCard({ option, selected, onChoose }: { option: FlowOption; selected: boolean; onChoose: () => void }) {
  return (
    <button
      type="button"
      data-testid={`option-${option.value}`}
      aria-pressed={selected}
      onClick={onChoose}
      className={
        'group flex min-h-[3.75rem] w-full items-center gap-4 rounded-control border-2 px-4 py-3.5 text-left text-lg leading-snug transition-[border-color,background-color,box-shadow] duration-150 sm:px-5 ' +
        (selected
          ? 'border-brand bg-brand-soft font-semibold text-ink shadow-e2'
          : 'border-line-strong/70 bg-card font-medium text-ink shadow-e1 hover:border-brand hover:shadow-e2 active:bg-brand-tint')
      }
    >
      <span
        aria-hidden="true"
        className={
          'flex size-7 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-150 ' +
          (selected ? 'border-brand bg-brand text-white' : 'border-line-strong bg-card group-hover:border-brand')
        }
      >
        {selected && (
          <span className="animate-pop">
            <Icon name="check" className="size-4" strokeWidth={3.2} />
          </span>
        )}
      </span>
      <span className="flex-1">{option.label}</span>
    </button>
  );
}

export function QuestionScreen({ questionId }: { questionId: QuestionId }) {
  const question = QUESTIONS.find((q) => q.id === questionId)!;
  const s = useAppState();
  const walk = useMemo(() => walkAnswers(s.answers), [s.answers]);
  const [picked, setPicked] = useState<string | undefined>(s.answers[questionId]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const headingRef = useHeadingFocus<HTMLHeadingElement>();

  useEffect(() => {
    track('step_view', questionId);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [questionId]);

  const at = walk.path.indexOf(questionId);
  const previous = at === -1 ? walk.path[walk.path.length - 1] : walk.path[at - 1];
  const backFallback = previous ? pathForTarget(previous) : '/';
  const percent = questionProgress(questionId, walk.path);
  const number = at === -1 ? walk.path.length + 1 : at + 1;

  const choose = (value: string) => {
    setPicked(value);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const earlier = getState().answers;
      setAnswer(questionId, value);
      track('step_complete', questionId);
      navigate(pathForTarget(resolveNext(questionId, value, earlier)));
    }, uiConfig.autoAdvanceMs);
  };

  return (
    <Shell progress={percent} step={{ label: `Question ${number}`, hint: motivation(percent) }}>
      <div data-testid="question" data-question-id={questionId} className="animate-step-in">
        <BackButton onClick={() => goBack(backFallback)} />
        <h1 ref={headingRef} tabIndex={-1} id="q-heading" className={headingClass}>
          {question.text}
        </h1>
        {question.helpText && (
          <p id="q-help" className="mt-3 text-[1.0625rem] text-ink-2">
            {question.helpText}
          </p>
        )}
        <div
          role="group"
          aria-labelledby="q-heading"
          aria-describedby={question.helpText ? 'q-help' : undefined}
          onKeyDown={rovingFocus}
          className="mt-7 flex flex-col gap-3"
        >
          {question.options.map((o) => (
            <OptionCard key={o.value} option={o} selected={picked === o.value} onChoose={() => choose(o.value)} />
          ))}
        </div>
        <div className="mt-8">
          <TrustLine>Your answers are never shared with advertisers.</TrustLine>
        </div>
      </div>
    </Shell>
  );
}
