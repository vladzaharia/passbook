import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { AI_UI } from '../../../shared/copy/assistant-ui.ts';
import { formatClock } from '../../lib/format.ts';
import { StepList, type StepListItem, useNow } from '../../ui/index.ts';
import { RunBar } from '../../ui/operation/run-bar.tsx';
import { RunPreview } from './run-preview.tsx';

export const PHASES = ['reading', 'choosing', 'drafting', 'checking', 'making', 'ready'] as const;

/** Each phase's marker: behind the current one done, the current one turning, the rest to do. */
export function phaseItems(run: AssistantRun): StepListItem[] {
  const at = run.phase ? PHASES.indexOf(run.phase) : -1;
  return PHASES.map((id, i) => ({
    id,
    label: AI_UI.phases[id],
    state: i < at || run.status === 'done' ? 'done' : i === at ? 'working' : 'todo',
    ...(id === 'choosing' && run.phaseDetail && i <= at
      ? { meta: <span className="font-semibold text-fg-strong">{run.phaseDetail}</span> }
      : {}),
  }));
}

/** Step 2: the six phases, the model's interim line and the buddy on the bar. */
export function BuildStep({ run }: { run: AssistantRun }) {
  const now = useNow(1000);
  const at = Math.max(0, run.phase ? PHASES.indexOf(run.phase) : 0);
  return (
    <section
      aria-label={AI_UI.building}
      className="flex flex-col gap-5 rounded-lg border border-border bg-surface-raised p-5"
    >
      <RunBar
        done={at}
        total={PHASES.length}
        label={AI_UI.building}
        scene="busy"
        text={run.phase ? AI_UI.phases[run.phase] : AI_UI.building}
        meta={`Step ${at + 1} of ${PHASES.length}`}
        aside={
          <span aria-hidden className="font-mono text-xs tabular-nums text-fg-muted">
            {formatClock(Math.max(0, now - run.startedAt))}
          </span>
        }
      />
      <StepList label={AI_UI.building} items={phaseItems(run)} />
      {run.interim ? (
        <p aria-live="polite" className="text-sm text-fg-muted">
          {run.interim}
        </p>
      ) : null}
      {run.preview ? (
        <div className="min-[1024px]:hidden">
          <RunPreview preview={run.preview} />
        </div>
      ) : null}
    </section>
  );
}

/** The live preview: the draft's card, filling in as the run drafts. */
export function BuildAside({ run }: { run: AssistantRun }) {
  return <RunPreview preview={run.preview} />;
}
