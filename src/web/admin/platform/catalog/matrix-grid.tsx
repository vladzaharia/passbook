// biome-ignore-all lint/a11y/useFocusableInteractive: ARIA grid; the roving button inside each cell is the tab stop
// biome-ignore-all lint/a11y/useSemanticElements: CSS grid with sticky tracks needs div roles, not a table
import { ChevronRight } from 'lucide-react';
import { type CSSProperties, useRef } from 'react';
import { GROUP_AREA, rowIconFor } from '@/web/billing/inclusions/row-icons.ts';
import { Badge } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import { type CellIssue, cellId } from './draft-edits.ts';
import { type NavRowKind, useGridNav } from './grid-nav.ts';
import { MatrixCellView } from './matrix-cell.tsx';
import type { Matrix, MatrixArea, MatrixPlan, SetValue } from './matrix-model.ts';
import '@/generated/plan-icons.css';
import './matrix.css';

export interface CellRef {
  plan: string;
  /** The feature's key; an option line edits its feature's value. */
  key: string;
  /** The row: the key, or the option line's id. */
  line: string;
}

export interface MatrixGridProps {
  /** Filtered areas and rows. */
  matrix: Matrix;
  /** The columns shown: every plan, or the one picked on a phone. */
  plans: readonly MatrixPlan[];
  issues: ReadonlyMap<string, CellIssue[]>;
  readOnly: boolean;
  open: ReadonlySet<string>;
  onToggle: (title: string) => void;
  editing: CellRef | null;
  onEdit: (ref: CellRef | null) => void;
  onCommit: (ref: CellRef, value: SetValue) => void;
  onRevert: (ref: CellRef) => void;
  /** An open editor holds a typed value that is not committed yet. */
  onDirty: (dirty: boolean) => void;
}

const accent = (iconId: string): CSSProperties =>
  ({ '--plan-accent': `var(--plan-accent-${iconId}, var(--pk-accent))` }) as CSSProperties;

function AreaRow({
  area,
  plans,
  expanded,
  onToggle,
  stop,
  controls,
}: {
  area: MatrixArea;
  plans: readonly MatrixPlan[];
  expanded: boolean;
  onToggle: () => void;
  stop: ReturnType<ReturnType<typeof useGridNav>['stop']>;
  controls: string;
}) {
  const areaKey = GROUP_AREA[area.title]?.replace(/^area-/, '');
  const icon = rowIconFor('', area.title);
  const style = { '--area': `var(--row-area-${areaKey ?? 'service'})` } as CSSProperties;
  return (
    <div role="row" className="mx-row mx-area" style={style}>
      <div role="rowheader" className="mx-sticky mx-area-head">
        <button
          type="button"
          {...stop}
          aria-expanded={expanded}
          aria-controls={controls}
          onClick={onToggle}
          className="flex h-full min-h-11 w-full cursor-pointer items-center gap-2 px-3 text-left text-sm font-semibold text-fg-strong outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-focus"
        >
          <ChevronRight aria-hidden className="mx-chev size-4 shrink-0 text-fg-muted" />
          {icon ? <RowIcon icon={icon} /> : null}
          <span className="truncate">{area.title}</span>
          {area.edited > 0 ? <Badge tone="success">{area.edited}</Badge> : null}
        </button>
      </div>
      {plans.map((p) => {
        const count = area.counts.find((c) => c.plan === p.id);
        const on = count?.on ?? 0;
        const total = count?.total ?? 0;
        return (
          <div role="gridcell" key={p.id} className="flex min-w-0 items-center gap-2 px-3 text-xs">
            <span aria-hidden className="mx-bar">
              <span style={{ transform: `scaleX(${total ? on / total : 0})` }} />
            </span>
            <span className="whitespace-nowrap text-fg-muted">
              {on} of {total}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** The matrix: sticky feature column and plan header, collapsible areas, a gridcell per plan. */
export function MatrixGrid(p: MatrixGridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const kinds: NavRowKind[] = p.matrix.areas.flatMap((a) => [
    'area' as const,
    ...(p.open.has(a.title) ? a.rows.map(() => 'row' as const) : []),
  ]);
  const nav = useGridNav(gridRef, kinds, p.plans.length);
  let r = -1;
  const style = { '--n': p.plans.length } as CSSProperties;
  return (
    <div className="mx-scroll relative overflow-auto rounded-xl border border-border bg-surface-raised">
      <div
        ref={gridRef}
        role="grid"
        aria-label="Features by plan"
        aria-readonly={p.readOnly || undefined}
        style={style}
        onKeyDown={nav.onKeyDown}
        className="mx-grid"
      >
        <div role="row" className="mx-row mx-head">
          <div role="columnheader" className="mx-sticky mx-head-cell px-3 text-sm text-fg-muted">
            Feature
          </div>
          {p.plans.map((pl) => (
            <div
              role="columnheader"
              key={pl.id}
              style={accent(pl.iconId)}
              className="mx-head-cell mx-plan flex items-center gap-2 px-3 text-sm font-semibold text-fg-strong"
            >
              <PlanIcon id={pl.iconId} className="size-5 shrink-0" />
              <span className="line-clamp-2 min-w-0 leading-tight">{pl.name}</span>
            </div>
          ))}
        </div>
        {p.matrix.areas.map((area) => {
          const expanded = p.open.has(area.title);
          const groupId = `mx-${area.title.replace(/\W+/g, '-')}`;
          r += 1;
          const areaRow = r;
          return (
            <div role="rowgroup" key={area.title}>
              <AreaRow
                area={area}
                plans={p.plans}
                expanded={expanded}
                controls={groupId}
                onToggle={() => p.onToggle(area.title)}
                stop={nav.stop(areaRow, 0)}
              />
              <div id={groupId} role="presentation" hidden={!expanded}>
                {expanded
                  ? area.rows.map((row) => {
                      r += 1;
                      const rowAt = r;
                      const icon = rowIconFor(row.key, area.title);
                      return (
                        <div role="row" key={row.id} className="mx-row mx-feature">
                          <div role="rowheader" className="mx-sticky mx-feature-head">
                            <span className="flex h-full min-h-11 items-center gap-2 px-3 text-sm text-fg">
                              {icon ? (
                                <RowIcon icon={icon} />
                              ) : (
                                <span className="size-5 shrink-0" />
                              )}
                              <span className="truncate">{row.label}</span>
                            </span>
                          </div>
                          {p.plans.map((pl, col) => {
                            const cell = row.cells.find((c) => c.plan === pl.id);
                            if (!cell) return null;
                            const ref: CellRef = { plan: pl.id, key: row.key, line: row.id };
                            return (
                              <MatrixCellView
                                key={pl.id}
                                row={row}
                                cell={cell}
                                plan={pl}
                                issues={p.issues.get(cellId(pl.id, row.key)) ?? []}
                                readOnly={p.readOnly}
                                editing={p.editing?.plan === pl.id && p.editing.line === row.id}
                                stop={nav.stop(rowAt, col)}
                                onOpen={() => p.onEdit(ref)}
                                onClose={() => p.onEdit(null)}
                                onCommit={(v) => p.onCommit(ref, v)}
                                onRevert={() => p.onRevert(ref)}
                                onDirty={p.onDirty}
                              />
                            );
                          })}
                        </div>
                      );
                    })
                  : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
