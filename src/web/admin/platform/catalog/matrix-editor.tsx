import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { optionLines } from '@/shared/entitlement-options.ts';
import { UnsavedChangesDialog, useUnsavedChangesGuard } from '@/web/ui/index.ts';
import { changedMessage, withChanged } from './draft-conflicts.ts';
import {
  type CellEdits,
  cellId,
  editCount,
  NO_EDITS,
  placeViolations,
  revertEdit,
  revertOption,
  reviewItems,
  setEdit,
} from './draft-edits.ts';
import { type CellRef, MatrixGrid } from './matrix-grid.tsx';
import {
  buildMatrix,
  editedCount,
  filterMatrix,
  type MatrixFilter,
  type SetValue,
} from './matrix-model.ts';
import { MatrixSaveBar } from './matrix-save-bar.tsx';
import { NoRows } from './matrix-states.tsx';
import { MatrixToolbar } from './matrix-toolbar.tsx';
import { withRefused } from './patch-problems.ts';
import { type CatalogDraft, catalogKeys, useValidateVersion } from './queries.ts';
import { ReviewDialog } from './review-dialog.tsx';
import { useNarrow } from './use-narrow.ts';
import { useSaveDraft } from './use-save-draft.ts';

/** Every plan at once, editable in place while the version is a draft. */
export function MatrixEditor({
  draft,
  base,
  onBlocked,
  onDirty,
}: {
  draft: CatalogDraft;
  base: CatalogDraft | undefined;
  /** The stored draft has an error: a publish would be refused. */
  onBlocked?: (blocked: boolean) => void;
  /** There are edits not yet saved. */
  onDirty?: (dirty: boolean) => void;
}) {
  const client = useQueryClient();
  const [locked, setLocked] = useState(false);
  const readOnly = draft.status !== 'draft' || locked;
  const [edits, setEdits] = useState<CellEdits>(NO_EDITS);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MatrixFilter>('all');
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null);
  const [editing, setEditing] = useState<CellRef | null>(null);
  const [typing, setTyping] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [planPick, setPlanPick] = useState<string | undefined>();
  const box = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(box);

  const full = useMemo(() => buildMatrix({ draft, base, edits }), [draft, base, edits]);
  const shown = useMemo(() => filterMatrix(full, { filter, query }), [full, filter, query]);
  const validation = useValidateVersion(readOnly ? undefined : draft.version);
  const violations = validation.data?.violations ?? [];
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const blocked = violations.some((v) => v.severity === 'error');
  useEffect(() => onBlocked?.(blocked), [blocked, onBlocked]);

  const changes = editCount(edits);
  const dirty = changes > 0 || typing;
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  const guard = useUnsavedChangesGuard(!readOnly && (changes > 0 || typing));
  const forced = filter !== 'all' || query.trim() !== '';
  const initialOpen = open ?? new Set(full.areas.slice(0, 1).map((a) => a.title));
  const opened = forced ? new Set(shown.areas.map((a) => a.title)) : initialOpen;
  const allOpen = shown.areas.length > 0 && shown.areas.every((a) => opened.has(a.title));
  const planId = full.plans.find((p) => p.id === planPick)?.id ?? full.plans[0]?.id;
  const columns = narrow ? full.plans.filter((p) => p.id === planId) : full.plans;

  const save = useSaveDraft({
    version: draft.version,
    etag: draft.etag,
    editable: !readOnly,
    edits,
    matrix: full,
    base,
    onSaved: () => {
      setEdits(NO_EDITS);
      setConfirmed(new Set());
    },
    onReloaded: (rebased) => {
      setEdits(rebased);
      setConfirmed(new Set());
    },
  });
  const issues = useMemo(
    () =>
      withRefused(
        withChanged(placeViolations(violations, full).cells, save.changed, edits),
        save.refusedCells,
      ),
    [violations, full, save.changed, edits, save.refusedCells],
  );
  const items = useMemo(
    () =>
      reviewItems(full).map((i) => {
        const c = save.changed[cellId(i.plan, i.key)];
        return c ? { ...i, changed: changedMessage(c) } : i;
      }),
    [full, save.changed],
  );
  // The published version takes no edits: dismissing the notice drops them and the grid goes read-only.
  const dismiss = (open: boolean) => {
    setReviewing(open);
    if (open || save.phase.kind !== 'published') return;
    setEdits(NO_EDITS);
    setLocked(true);
    void client.invalidateQueries({ queryKey: catalogKeys.version(draft.version) });
  };

  const find = (ref: CellRef) => {
    for (const a of full.areas)
      for (const r of a.rows) {
        if (r.key !== ref.key) continue;
        return r.cells.find((c) => c.plan === ref.plan);
      }
    return undefined;
  };
  const commit = (ref: CellRef, value: SetValue) => {
    setEdits((e) => setEdit(e, ref.plan, ref.key, value, find(ref)?.stored));
    setEditing(null);
  };
  const toggle = (title: string) =>
    setOpen(() => {
      const next = new Set(opened);
      if (!next.delete(title)) next.add(title);
      return next;
    });

  const review = () => {
    save.setPhase({ kind: 'review' });
    setReviewing(true);
  };

  return (
    <div ref={box} className="flex flex-col gap-3">
      <MatrixToolbar
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        edited={editedCount(full)}
        allOpen={allOpen}
        onToggleAll={() => setOpen(allOpen ? new Set() : new Set(shown.areas.map((a) => a.title)))}
        narrow={narrow}
        plans={full.plans}
        plan={planId ?? ''}
        onPlan={setPlanPick}
      />
      {shown.areas.length === 0 ? (
        <NoRows
          query={query}
          filter={filter}
          onClear={() => {
            setQuery('');
            if (filter === 'differ') setFilter('all');
          }}
        />
      ) : (
        <MatrixGrid
          matrix={shown}
          plans={columns}
          issues={issues}
          readOnly={readOnly}
          open={opened}
          onToggle={toggle}
          editing={editing}
          onEdit={setEditing}
          onDirty={setTyping}
          onCommit={commit}
          onRevert={(ref) => {
            const line = optionLines(ref.key)?.find((l) => l.id === ref.line);
            const cell = find(ref);
            setEdits((e) =>
              line && cell
                ? revertOption(e, ref.plan, line, cell)
                : revertEdit(e, ref.plan, ref.key),
            );
            setEditing(null);
          }}
        />
      )}
      {readOnly ? null : (
        <>
          <MatrixSaveBar
            changes={changes}
            problems={violations.length}
            saving={save.saving}
            onReview={review}
            onDiscard={() => setEdits(NO_EDITS)}
          />
          <ReviewDialog
            open={reviewing}
            onOpenChange={dismiss}
            phase={save.phase}
            items={items}
            confirmed={confirmed}
            onConfirm={(plan, key, keep) =>
              setConfirmed((prev) => {
                const next = new Set(prev);
                if (keep) next.add(cellId(plan, key));
                else next.delete(cellId(plan, key));
                return next;
              })
            }
            plans={full.plans}
            onUndo={(plan, key) => setEdits((e) => revertEdit(e, plan, key))}
            onSave={() => {
              void save.save().then((end) => end === 'closed' && setReviewing(false));
            }}
            onReload={() => void save.reload()}
          />
          <UnsavedChangesDialog blocker={guard} />
        </>
      )}
    </div>
  );
}
