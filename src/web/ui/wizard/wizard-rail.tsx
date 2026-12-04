import { Lock } from 'lucide-react';
import { type CSSProperties, useId } from 'react';
import { cn } from '../../lib/cn.ts';
import { StepMarker } from '../step-marker.tsx';
import { Tooltip } from '../tooltip.tsx';
import type { WizardStepState, WizardStepView } from './wizard-types.ts';

/**
 * One rail row: a marker, the title and a one-line summary. Done and invalid steps are buttons
 * (`onGo`), a locked step keeps its lock and reason, the current step carries `aria-current`.
 * A skipped step shows a dashed marker and a muted "Not needed" (or the step's `skipSummary`); an
 * invalid one shows its value in danger. The line below fills accent once this step is done.
 */
export function WizardRailItem({
  step: s,
  n,
  state,
  summary,
  fresh,
  last,
  onGo,
  lockedReason,
}: {
  step: WizardStepView['steps'][number];
  n: number;
  state: WizardStepState;
  /** The value chosen; for an invalid step with no value, the first error's short text, else nothing. */
  summary: string | undefined;
  fresh: boolean;
  last: boolean;
  onGo?: (() => void) | undefined;
  lockedReason?: string | undefined;
}) {
  const base = useId();
  const here = state === 'current';
  const locked = Boolean(s.locked) && !here;
  const skipped = state === 'skipped';
  const invalid = state === 'invalid';
  const line =
    state === 'done' || invalid ? summary : skipped ? (s.skipSummary ?? 'Not needed') : undefined;
  const reason = lockedReason ?? 'Locked.';
  const word = locked ? 'done, locked' : invalid ? 'needs attention' : skipped ? 'skipped' : '';
  const ids = { title: `${base}-t`, detail: `${base}-d`, word: `${base}-w` };
  const body = (
    <>
      <StepMarker state={state} n={n} fresh={fresh} />
      <span className="flex min-w-0 flex-col pt-0.5 text-left">
        <span
          id={ids.title}
          className={cn(
            'flex items-center gap-1.5 text-sm',
            here ? 'font-medium text-fg-strong' : state === 'done' ? 'text-fg' : 'text-fg-muted',
            invalid && 'text-fg-strong',
            onGo && 'group-hover:text-fg-strong',
          )}
        >
          {s.title}
          {locked ? <Lock aria-hidden className="size-3 shrink-0 text-fg-muted" /> : null}
        </span>
        {line ? ' ' : null}
        {line ? (
          <span
            id={ids.detail}
            title={line}
            className={cn('truncate text-xs', invalid ? 'text-danger' : 'text-fg-muted')}
          >
            {line}
          </span>
        ) : null}
        {word ? (
          <span id={ids.word} className="sr-only">
            {word}
            {locked ? `. ${reason}` : ''}
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <li className={cn('relative', !last && 'pb-6')}>
      {last ? null : (
        <span
          aria-hidden
          className="absolute top-6 bottom-0 left-3 w-px -translate-x-1/2 bg-border"
        >
          <span
            className="wl-fill absolute inset-0 origin-top bg-accent"
            style={{ transform: `scaleY(${state === 'done' ? 1 : 0})` } as CSSProperties}
          />
        </span>
      )}
      {onGo && !locked ? (
        <button
          type="button"
          aria-labelledby={line ? `${ids.title} ${ids.detail}` : ids.title}
          aria-describedby={word ? ids.word : undefined}
          onClick={onGo}
          className="group flex w-full items-start gap-3 rounded-md"
        >
          {body}
        </button>
      ) : locked ? (
        <Tooltip content={reason} side="right">
          <div data-locked="" className="flex items-start gap-3">
            {body}
          </div>
        </Tooltip>
      ) : (
        <div aria-current={here ? 'step' : undefined} className="flex items-start gap-3">
          {body}
        </div>
      )}
    </li>
  );
}
