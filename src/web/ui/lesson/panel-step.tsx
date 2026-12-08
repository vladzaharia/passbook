import { ChevronDown, ChevronUp, MousePointerClick, Pause } from 'lucide-react';
import { REHEARSAL_COPY as C, stepOf } from '../../../shared/copy/rehearsal.ts';
import { Button } from '../button.tsx';
import { IconButton } from '../icon-button.tsx';
import { StepMarker } from '../step-marker.tsx';
import type { LessonActions, LessonStepView, LessonView } from './store.ts';

/** The step the person is on: number, title, one sentence, the control, and the hint when open. */
export function PanelStep({ view }: { view: LessonView }) {
  const { step, phase } = view;
  if (!step) return null;
  const passed = phase === 'passed';
  const status = passed
    ? C.stepDone
    : view.failed
      ? C.stepFailed
      : phase === 'seeking'
        ? C.seeking
        : null;
  return (
    <div key={step.id} className="rh-step flex flex-col gap-2 px-4 py-3">
      <div aria-live="polite" className="flex flex-col gap-2">
        <div className="flex items-center gap-2 text-xs text-fg-muted tabular-nums">
          <StepMarker
            key={view.tick}
            state={passed ? 'done' : 'current'}
            n={step.n}
            size="sm"
            fresh={passed && view.tick > 0}
          />
          <span>{stepOf(step.n, step.of)}</span>
          {status ? <span className="text-fg">{status}</span> : null}
        </div>
        <h3 className="m-0 text-sm font-semibold text-fg-strong">{step.title}</h3>
      </div>
      <p className="m-0 text-sm text-fg">{step.body}</p>
      {step.control ? (
        <span className="inline-flex max-w-full items-center gap-1.5 self-start rounded-md border border-accent bg-accent-subtle px-2 py-1 text-xs text-accent-fg">
          <MousePointerClick aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{step.control}</span>
        </span>
      ) : null}
      {view.hintOpen && step.hint ? (
        <p className="rh-fade m-0 border-l-2 border-accent pl-3 text-sm text-fg-muted">
          {step.hint}
        </p>
      ) : null}
    </div>
  );
}

/** Show me, Hint, Skip step (Next on a read-only step). A passed step hides the two it just used. */
export function StepFooter({ view, actions }: { view: LessonView; actions: LessonActions }) {
  const { step } = view;
  if (!step) return null;
  const passed = view.phase === 'passed';
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
      {step.control ? (
        <Button
          size="sm"
          data-lesson-focus="showMe"
          className={passed ? 'invisible' : undefined}
          onClick={actions.showMe}
        >
          {C.showMe}
        </Button>
      ) : null}
      {step.hint ? (
        <Button
          size="sm"
          variant="outline"
          data-lesson-focus="hint"
          aria-expanded={view.hintOpen}
          onClick={actions.toggleHint}
        >
          {view.hintOpen ? C.hideHint : C.hint}
        </Button>
      ) : null}
      <Button
        size="sm"
        variant={step.point ? 'primary' : 'outline'}
        data-lesson-focus="skip"
        className={passed ? 'invisible' : undefined}
        onClick={actions.skip}
      >
        {step.point ? C.next : C.skipStep}
      </Button>
      <Button size="sm" variant="ghost" data-lesson-focus="end" onClick={actions.end}>
        {C.endLesson}
      </Button>
    </div>
  );
}

/** One line of the step for the compact bar and the collapsed sheet. */
export function LessonLine({ step }: { step: LessonStepView | null }) {
  if (!step) return null;
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className="shrink-0 text-xs text-fg-muted tabular-nums">{stepOf(step.n, step.of)}</span>
      <span className="min-w-0 truncate text-sm font-medium text-fg-strong">{step.title}</span>
    </div>
  );
}

/** Pause sits in the header beside Collapse, so the footer row never wraps it alone. */
export function PauseButton({ onPause }: { onPause: () => void }) {
  return (
    <IconButton
      size="sm"
      label={C.pause}
      data-lesson-focus="pause"
      icon={<Pause aria-hidden />}
      onClick={onPause}
    />
  );
}

/** The collapse control, in its own file with the footer: one icon button, one name. */
export function CollapseButton({
  collapsed,
  onChange,
}: {
  collapsed: boolean;
  onChange: (collapsed: boolean) => void;
}) {
  return (
    <IconButton
      size="sm"
      label={collapsed ? C.expand : C.collapse}
      data-lesson-focus="collapse"
      aria-expanded={!collapsed}
      icon={collapsed ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
      onClick={() => onChange(!collapsed)}
    />
  );
}

/** Paused, wrong turn and not-available bodies: a sentence and one way back. */
export function NoticeBody({
  title,
  text,
  action,
  label,
  focus,
}: {
  title: string;
  text?: string | null;
  action?: (() => void) | null;
  label?: string;
  focus?: string;
}) {
  return (
    <div className="rh-step flex flex-col gap-2 px-4 py-3">
      <h3 aria-live="polite" className="m-0 text-sm font-semibold text-fg-strong">
        {title}
      </h3>
      {text ? <p className="m-0 text-sm text-fg">{text}</p> : null}
      {action && label ? (
        <Button size="sm" className="self-start" data-lesson-focus={focus} onClick={action}>
          {label}
        </Button>
      ) : null}
    </div>
  );
}

/** What the compact bar and the collapsed sheet show beside the collapse control. */
export function QuickBar({
  view,
  actions,
  collapsed,
  onCollapse,
}: {
  view: LessonView;
  actions: LessonActions;
  collapsed: boolean;
  onCollapse: (collapsed: boolean) => void;
}) {
  const quick = quickActions(view, actions);
  const line =
    view.step &&
    view.phase !== 'paused' &&
    view.phase !== 'wrongTurn' &&
    view.phase !== 'blocked' &&
    view.phase !== 'finished';
  return (
    <div className="flex h-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
      <div className="flex min-w-0 flex-1 basis-48 items-center">
        {line ? (
          <LessonLine step={view.step} />
        ) : (
          <span aria-live="polite" className="min-w-0 truncate text-sm font-medium text-fg-strong">
            {PHASE_WORD[view.phase]}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {quick.map((q) => (
          <Button
            key={q.focus}
            size="sm"
            variant={q.outline ? 'outline' : 'primary'}
            data-lesson-focus={q.focus}
            onClick={q.run}
          >
            {q.label}
          </Button>
        ))}
        <CollapseButton collapsed={collapsed} onChange={onCollapse} />
      </div>
    </div>
  );
}

const PHASE_WORD: Record<LessonView['phase'], string> = {
  seeking: C.seeking,
  step: '',
  passed: C.stepDone,
  wrongTurn: C.wrongTurn,
  blocked: C.blocked,
  paused: C.paused,
  finished: C.finished,
};

interface Quick {
  label: string;
  focus: string;
  run: () => void;
  outline?: boolean;
}

function quickActions(view: LessonView, a: LessonActions): Quick[] {
  switch (view.phase) {
    case 'paused':
      return [{ label: C.resume, focus: 'resume', run: a.resume }];
    case 'wrongTurn':
      return [{ label: C.backToLesson, focus: 'back', run: a.back }];
    case 'blocked':
      return view.blocked?.next
        ? [{ label: C.nextChapter, focus: 'nextChapter', run: a.nextChapter }]
        : [];
    case 'finished':
      return [
        { label: C.keep, focus: 'keep', run: a.keep },
        { label: C.discard, focus: 'discard', run: a.discard, outline: true },
      ];
    default:
      return view.step?.control ? [{ label: C.showMe, focus: 'showMe', run: a.showMe }] : [];
  }
}
