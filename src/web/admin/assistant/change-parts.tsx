import { Link } from '@tanstack/react-router';
import { Minus, Pencil, Plus } from 'lucide-react';
import type { AssistantRun, AssistantStatus } from '@/shared/contracts/assistant.ts';
import {
  AI_CHANGE,
  AI_UI,
  aiLow,
  aiOutOfCredits,
  aiPaused,
} from '../../../shared/copy/assistant-ui.ts';
import { cn } from '../../lib/cn.ts';
import { formatClock, formatShortDateIn } from '../../lib/format.ts';
import { Button, Callout, StateView, StepList, type StepListItem, useNow } from '../../ui/index.ts';
import { RunBar } from '../../ui/operation/run-bar.tsx';
import type { ChangeRow } from './change-diff.ts';
import { gateOf } from './credits.ts';

const PHASES = ['reading', 'drafting', 'checking', 'ready'] as const;
const AT = {
  reading: 0,
  choosing: 0,
  drafting: 1,
  checking: 2,
  making: 3,
  ready: 3,
} as const;

/** A change run's four phases; the create flow's blueprint and Test-pass steps fold in. */
export function changePhases(run: AssistantRun): StepListItem[] {
  const at = run.phase ? AT[run.phase] : -1;
  return PHASES.map((id, i) => ({
    id,
    label: AI_CHANGE.phases[id],
    state: i < at || run.status === 'done' ? 'done' : i === at ? 'working' : 'todo',
  }));
}

/** What the member asked, kept above every state. */
export function Asked({ text }: { text: string }) {
  return (
    <p className="m-0 flex items-start gap-2 rounded-md bg-surface-sunken px-3 py-2 text-sm text-fg-strong">
      <Pencil aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0 break-words">{text}</span>
    </p>
  );
}

export function ChangeRunning({ run }: { run: AssistantRun }) {
  const now = useNow(1000);
  const at = Math.max(0, run.phase ? AT[run.phase] : 0);
  return (
    <section aria-label={AI_CHANGE.changing} className="flex flex-col gap-4">
      <RunBar
        done={at}
        total={PHASES.length}
        label={AI_CHANGE.changing}
        scene="busy"
        text={AI_CHANGE.changing}
        meta={`Step ${at + 1} of ${PHASES.length}`}
        aside={
          <span aria-hidden className="font-mono text-xs tabular-nums text-fg-muted">
            {formatClock(Math.max(0, now - run.startedAt))}
          </span>
        }
      />
      <StepList label={AI_CHANGE.changing} items={changePhases(run)} />
      {run.interim ? (
        <p aria-live="polite" className="m-0 text-sm text-fg-muted">
          {run.interim}
        </p>
      ) : null}
    </section>
  );
}

const MARK = {
  '+': { icon: Plus, tone: 'text-success' },
  '~': { icon: Pencil, tone: 'text-warning' },
  '-': { icon: Minus, tone: 'text-danger' },
} as const;

/** The parts the change touches. */
export function ChangeList({ rows }: { rows: readonly ChangeRow[] }) {
  return (
    <ul
      aria-label={AI_CHANGE.changes}
      className="m-0 flex list-none flex-col divide-y divide-border rounded-lg border border-border p-0"
    >
      {rows.map((r) => {
        const { icon: Icon, tone } = MARK[r.mark];
        return (
          <li key={r.title} className="flex items-start gap-3 px-3 py-2.5 text-sm">
            <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone)} />
            <span className="min-w-0 flex-1">
              <span className="font-medium text-fg-strong">{r.title}</span>
              {r.note ? <span className="block text-xs text-fg-muted">{r.note}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const OUTCOME: Partial<Record<AssistantRun['status'], { title: string; body: string }>> = {
  cancelled: { title: AI_UI.stopped.title, body: AI_UI.nothingSaved },
  capped: { title: AI_UI.capped.title, body: AI_UI.nothingSaved },
  refused: AI_UI.refused,
  killed: AI_UI.killed,
};

/** A run that ended without a proposal: what happened and that nothing changed. */
export function ChangeOutcome({
  run,
  stale = false,
  empty = false,
  staleCopy = AI_CHANGE.stale,
}: {
  run: AssistantRun;
  stale?: boolean;
  empty?: boolean;
  staleCopy?: { title: string; body: string };
}) {
  const copy = stale
    ? staleCopy
    : empty
      ? AI_CHANGE.noChanges
      : run.status === 'question'
        ? { title: AI_UI.question.title, body: run.interim ?? '' }
        : (OUTCOME[run.status] ?? AI_CHANGE.failed);
  const failed = !OUTCOME[run.status] && run.status !== 'question';
  return (
    <StateView
      size="panel"
      state={failed ? 'failed' : 'empty'}
      art="wallet"
      artState="lost"
      mood="sad"
      title={copy.title}
      line={copy.body || undefined}
      alert={failed}
    />
  );
}

/** Out, paused or low: the callout above the composer. */
export function GateNote({ status, orgId }: { status: AssistantStatus; orgId: string }) {
  const gate = gateOf(status);
  const date = formatShortDateIn(status.credits.resetsAt, status.credits.timeZone);
  if (gate.kind === 'paused') return <Callout tone="info">{aiPaused(date)}</Callout>;
  if (gate.kind === 'out') {
    return (
      <Callout tone="warning">
        {aiOutOfCredits(date)}
        {status.nextPlan ? (
          <Button asChild variant="outline" size="sm" className="mt-2 w-fit">
            <Link to="/admin/o/$orgId/plan" params={{ orgId }}>
              {`${AI_UI.upgrade} to ${status.nextPlan.name}`}
            </Link>
          </Button>
        ) : null}
      </Callout>
    );
  }
  if (gate.tone === 'low' && gate.left !== null) {
    return <Callout tone="warning">{aiLow(gate.left, date)}</Callout>;
  }
  return null;
}
