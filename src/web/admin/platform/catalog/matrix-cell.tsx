// biome-ignore-all lint/a11y/useFocusableInteractive: ARIA grid; the roving button inside each cell is the tab stop
// biome-ignore-all lint/a11y/useSemanticElements: CSS grid with sticky tracks needs div roles, not a table

import { Check, CircleX, Infinity as InfinityIcon, Minus, TriangleAlert } from 'lucide-react';
import { useRef } from 'react';
import { cn } from '@/web/lib/cn.ts';
import { Popover, PopoverContent, PopoverTrigger } from '@/web/ui/index.ts';
import { CellEditor, type EditorHandle } from './cell-editor.tsx';
import type { CellIssue } from './draft-edits.ts';
import type { MatrixCell, MatrixPlan, MatrixRow, SetValue } from './matrix-model.ts';

/** A value in short form: a check, a dash, an infinity sign, or its text. */
function Short({ row, cell }: { row: MatrixRow; cell: MatrixCell }) {
  if (row.kind === 'flag')
    return cell.off ? (
      <Minus aria-hidden className="size-4 text-fg-subtle" />
    ) : (
      <Check aria-hidden className="size-4 text-accent-fg" />
    );
  if (row.kind === 'limit' && cell.value === null)
    return <InfinityIcon aria-hidden className="size-4 text-fg-strong" />;
  if (cell.off) return <Minus aria-hidden className="size-4 text-fg-subtle" />;
  return <span className="truncate font-medium text-fg-strong">{cell.text}</span>;
}

/** What the cell replaces: the unsaved change's stored value, else the published one. */
const oldText = (c: MatrixCell): string | undefined =>
  c.pending ? c.storedText : c.edited ? c.baseText : undefined;

export function cellLabel(
  row: MatrixRow,
  cell: MatrixCell,
  plan: MatrixPlan,
  issues: readonly CellIssue[],
): string {
  const was = oldText(cell);
  const issue = issues[0];
  return [
    `${row.label}, ${plan.name}: ${cell.text}`,
    was === undefined ? '' : `, was ${was}`,
    issue ? `, ${issue.severity}: ${issue.message}` : '',
  ].join('');
}

export interface MatrixCellProps {
  row: MatrixRow;
  cell: MatrixCell;
  plan: MatrixPlan;
  issues: readonly CellIssue[];
  readOnly: boolean;
  editing: boolean;
  stop: { 'data-pos': string; tabIndex: number; onFocus: () => void };
  onOpen: () => void;
  onClose: () => void;
  onCommit: (value: SetValue) => void;
  onRevert: () => void;
  onDirty: (dirty: boolean) => void;
}

/** One gridcell. The button inside is the grid stop; editing opens the popover under it. */
export function MatrixCellView(p: MatrixCellProps) {
  const { row, cell, plan, issues } = p;
  const handle = useRef<EditorHandle | null>(null);
  const was = oldText(cell);
  const error = issues.find((i) => i.severity === 'error');
  const warn = !error && issues.length > 0;
  const body = (
    <button
      type="button"
      {...p.stop}
      aria-label={cellLabel(row, cell, plan, issues)}
      data-pending={cell.pending || undefined}
      onClick={p.readOnly ? undefined : p.onOpen}
      onKeyDown={(e) => {
        if (!p.readOnly && cell.pending && (e.key === 'Delete' || e.key === 'Backspace')) {
          e.preventDefault();
          p.onRevert();
        }
      }}
      className={cn(
        'mx-cell flex h-full min-h-11 w-full items-center gap-2 px-3 text-left text-sm outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-focus',
        p.readOnly ? 'cursor-default' : 'cursor-pointer hover:bg-state-hover-tint',
        cell.edited && 'bg-accent-subtle',
        cell.pending && 'ring-2 ring-inset ring-accent',
        error && 'bg-danger-subtle',
        warn && 'bg-warning-subtle',
      )}
    >
      {was === undefined ? null : (
        <span aria-hidden className="shrink-0 text-fg-subtle line-through">
          {was}
        </span>
      )}
      {was === undefined ? null : (
        <span aria-hidden className="text-fg-subtle">
          &rarr;
        </span>
      )}
      <Short row={row} cell={cell} />
      {error ? <CircleX aria-hidden className="ml-auto size-4 shrink-0 text-danger" /> : null}
      {warn ? <TriangleAlert aria-hidden className="ml-auto size-4 shrink-0 text-warning" /> : null}
    </button>
  );
  return (
    <div role="gridcell" className="min-w-0 border-b border-border">
      {p.readOnly ? (
        body
      ) : (
        <Popover open={p.editing} onOpenChange={(o) => (o ? p.onOpen() : p.onClose())}>
          <PopoverTrigger asChild>{body}</PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-72"
            onInteractOutside={(e) => {
              if (handle.current && !handle.current.settle()) e.preventDefault();
            }}
          >
            <CellEditor
              row={row}
              cell={cell}
              plan={plan}
              issues={issues}
              onCommit={p.onCommit}
              onCancel={p.onClose}
              onRevert={p.onRevert}
              handle={handle}
              onDirty={p.onDirty}
            />
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
