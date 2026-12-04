import { Ban, Bell, Clock, Layers, Moon, Pencil, RefreshCw, Undo2 } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { z } from 'zod';
import type { ChangeRunPreviewSchema } from '@/shared/contracts/broadcasts-change.ts';
import { formatCount, formatDateTime } from '../../../lib/format.ts';
import {
  Callout,
  CountUp,
  LoadingRail,
  type ReviewConsequence,
  Skeleton,
  useDelayed,
  type WizardReviewSection,
} from '../../../ui/index.ts';
import { CHANGE_COPY as C } from './copy.ts';
import { type FieldRow, opLabel } from './model.ts';
import { refusalText } from './refusal.ts';
import { SampleDiffs } from './sample-diffs.tsx';
import type { ChangeStepId } from './steps.ts';
import type { ChangeWizard } from './use-change-wizard.ts';

type Preview = z.infer<typeof ChangeRunPreviewSchema>;

export const blockedTotal = (p: Preview) => p.blocked.reduce((n, b) => n + b.count, 0);
/** Passes the run would change: the targeted, less those already set and those it can't touch. */
export const willChange = (p: Preview) => Math.max(0, p.targeted - p.unchanged - blockedTotal(p));

/** The tiles beyond 200 passes are scaled from the 200 newest. */
export const SAMPLED_PASSES = 200;

/** The counts are exact (200 passes or fewer) and nothing would change: Run has nothing to do. */
export const exactNothing = (p: Preview) =>
  !(p.estimated === true && p.targeted > SAMPLED_PASSES) && willChange(p) === 0;

function Tile({ label, value, i }: { label: string; value: number; i: number }) {
  return (
    <div
      style={{ '--i': i } as CSSProperties}
      className="flex flex-col-reverse rounded-lg border border-border bg-surface-sunken p-3"
    >
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="text-2xl font-semibold text-fg-strong">
        <CountUp value={value} />
      </dd>
    </div>
  );
}

/** One field's change in a line: "set to Sam", "extend by 1 years". */
export function rowLine(row: FieldRow): string {
  if (row.op === 'clear') return opLabel('clear');
  if (row.op === 'set') return `${opLabel('set')} ${String(row.value ?? '')}`.trim();
  const unit = row.op === 'extend' || row.op === 'shorten' ? ` ${C.units[row.unit]}` : '';
  return `${opLabel(row.op)} ${row.amount}${unit}`;
}

/** Whether the finished run offers an undo: something updated, and not a move to the latest design. */
export const undoable = (w: ChangeWizard, p: Preview) => w.kind !== 'design' && willChange(p) > 0;

/** The bands of Review: the passes, the change, and (not for a void, which tells nobody) the holders. */
export function reviewSections(
  w: ChangeWizard,
  which: string,
): WizardReviewSection<ChangeStepId>[] {
  const tells = w.notify && w.tellable;
  const startAt = w.startMs !== null ? formatDateTime(w.startMs) : null;
  const changeRows =
    w.kind === 'fields'
      ? w.rows.map((r) => ({
          icon: Pencil,
          title: w.fields.find((f) => f.key === r.key)?.label ?? r.key,
          line: rowLine(r),
        }))
      : [
          w.kind === 'void'
            ? { icon: Ban, title: C.kinds.void, line: C.kindLine.void }
            : { icon: Layers, title: C.kinds.design, line: C.kindLine.design },
        ];
  return [
    { id: 'review', title: C.review.which, edit: false, rows: [{ icon: RefreshCw, title: which }] },
    { id: 'change', title: C.review.change, rows: changeRows },
    ...(w.kind === 'void'
      ? []
      : [
          {
            id: 'holders' as const,
            title: C.review.holders,
            rows: [
              tells
                ? { icon: Bell, title: C.holders.tell, line: C.review.notifyLine }
                : { icon: Moon, title: C.holders.quiet, line: C.review.silentLine },
              { icon: Clock, title: C.review.start, line: startAt ?? C.review.startNow },
            ],
          },
        ]),
  ];
}

/** What running does, each line true for the kind: the update, who is told, when, the undo. */
export function reviewConsequences(w: ChangeWizard, p: Preview): ReviewConsequence[] {
  const will = willChange(p);
  const tells = w.notify && w.tellable;
  return [
    { icon: RefreshCw, text: C.review.updates(w.kind, will) },
    ...(tells ? [{ icon: Bell, text: C.holders.estimate(p.notified, p.silent) }] : []),
    ...(undoable(w, p) ? [{ icon: Undo2, text: C.review.undoLine }] : []),
  ];
}

/** C3: the server's dry run above the bands: counts, what can't change and sample diffs. */
export function ReviewPreview({
  w,
  picked,
}: {
  w: ChangeWizard;
  /** For Select all matching: the count the person selected. */
  picked: number | undefined;
}) {
  const p = w.preview.data;
  // The last counts stay readable while a re-check runs; a rail along the top says it is.
  const refreshing = useDelayed(w.preview.isFetching && p !== undefined);
  if (!p)
    return w.preview.isError ? (
      <Callout tone="danger">{refusalText(w.preview.error)}</Callout>
    ) : (
      <div role="status" aria-label={C.review.checking} className="flex flex-col gap-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-40" />
      </div>
    );
  const will = willChange(p);
  const tells = w.notify && w.tellable;
  const estimated = p.estimated === true && p.targeted > SAMPLED_PASSES;
  return (
    <div className="relative flex flex-col gap-4" aria-busy={w.preview.isFetching}>
      <LoadingRail show={refreshing} />
      <dl className="wl-stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile i={0} label={C.review.willChange} value={will} />
        <Tile i={1} label={C.review.alreadySet} value={p.unchanged} />
        <Tile
          i={2}
          label={tells ? C.review.notified : C.review.silent}
          value={tells ? p.notified : will}
        />
        <Tile i={3} label={C.review.cantChange} value={blockedTotal(p)} />
      </dl>
      {estimated ? <p className="text-sm text-fg-muted">{C.review.estimated}</p> : null}
      {picked !== undefined && p.targeted < picked ? (
        <Callout tone="info">{C.review.ofSelected(p.targeted, picked)}</Callout>
      ) : null}
      {p.blocked.length > 0 ? (
        <Callout
          tone="warning"
          items={p.blocked.map(
            (b) => `${formatCount(b.count)} ${C.review.blocked[b.code] ?? C.review.blockedOther}`,
          )}
        >
          {C.review.cantChange}
        </Callout>
      ) : null}
      {will === 0 && !estimated ? <Callout tone="info">{C.review.nothing}</Callout> : null}
      <section aria-label={C.review.samples} className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-fg-strong">{C.review.samples}</h3>
        <SampleDiffs samples={p.samples.slice(0, 5)} />
      </section>
    </div>
  );
}
