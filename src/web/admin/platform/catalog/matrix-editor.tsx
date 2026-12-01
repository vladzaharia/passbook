import { useEffect, useMemo, useRef, useState } from 'react';
import type { EntitlementValue } from '@/shared/contracts/entitlements.ts';
import { UnsavedChangesDialog, useUnsavedChangesGuard } from '@/web/ui/index.ts';
import {
  type CellEdits,
  editCount,
  NO_EDITS,
  placeViolations,
  revertEdit,
  reviewItems,
  setEdit,
} from './draft-edits.ts';
import { type CellRef, MatrixGrid } from './matrix-grid.tsx';
import { buildMatrix, editedCount, filterMatrix, type MatrixFilter } from './matrix-model.ts';
import { MatrixSaveBar } from './matrix-save-bar.tsx';
import { NoRows } from './matrix-states.tsx';
import { MatrixToolbar } from './matrix-toolbar.tsx';
import { type CatalogDraft, useValidateVersion } from './queries.ts';
import { ReviewDialog } from './review-dialog.tsx';
import { useNarrow } from './use-narrow.ts';
import { rebaseEdits, useSaveDraft } from './use-save-draft.ts';

/** Every plan at once, editable in place while the version is a draft. */
export function MatrixEditor({
  draft,
  base,
  onBlocked,
}: {
  draft: CatalogDraft;
  base: CatalogDraft | undefined;
  /** The stored draft has an error: a publish would be refused. */
  onBlocked?: (blocked: boolean) => void;
}) {
  const readOnly = draft.status !== 'draft';
  const [edits, setEdits] = useState<CellEdits>(NO_EDITS);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MatrixFilter>('all');
  const [open, setOpen] = useState<ReadonlySet<string> | null>(null);
  const [editing, setEditing] = useState<CellRef | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [planPick, setPlanPick] = useState<string | undefined>();
  const box = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(box);

  const full = useMemo(() => buildMatrix({ draft, base, edits }), [draft, base, edits]);
  const shown = useMemo(() => filterMatrix(full, { filter, query }), [full, filter, query]);
  const validation = useValidateVersion(readOnly ? undefined : draft.version);
  const violations = validation.data?.violations ?? [];
  const issues = useMemo(() => placeViolations(violations, full).cells, [violations, full]);
  const blocked = violations.some((v) => v.severity === 'error');
  useEffect(() => onBlocked?.(blocked), [blocked, onBlocked]);

  const changes = editCount(edits);
  const guard = useUnsavedChangesGuard(!readOnly && changes > 0);
  const forced = filter !== 'all' || query.trim() !== '';
  const initialOpen = open ?? new Set(full.areas.slice(0, 1).map((a) => a.title));
  const opened = forced ? new Set(shown.areas.map((a) => a.title)) : initialOpen;
  const allOpen = shown.areas.length > 0 && shown.areas.every((a) => opened.has(a.title));
  const planId = full.plans.find((p) => p.id === planPick)?.id ?? full.plans[0]?.id;
  const columns = narrow ? full.plans.filter((p) => p.id === planId) : full.plans;

  const save = useSaveDraft({
    version: draft.version,
    etag: draft.etag,
    edits,
    matrix: full,
    onSaved: () => setEdits(NO_EDITS),
    onReloaded: (fresh) =>
      setEdits((prev) => rebaseEdits(prev, buildMatrix({ draft: fresh, base, edits: NO_EDITS }))),
  });

  const find = (ref: CellRef) => {
    for (const a of full.areas)
      for (const r of a.rows) {
        if (r.key !== ref.key) continue;
        return r.cells.find((c) => c.plan === ref.plan);
      }
    return undefined;
  };
  const commit = (ref: CellRef, value: EntitlementValue) => {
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
          onCommit={commit}
          onRevert={(ref) => {
            setEdits((e) => revertEdit(e, ref.plan, ref.key));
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
            onOpenChange={setReviewing}
            phase={save.phase}
            items={reviewItems(full)}
            plans={full.plans}
            onUndo={(plan, key) => setEdits((e) => revertEdit(e, plan, key))}
            onSave={() => {
              void save.save().then((end) => end === 'closed' && setReviewing(false));
            }}
            onReload={() => void save.reload().then(() => setReviewing(false))}
          />
          <UnsavedChangesDialog blocker={guard} />
        </>
      )}
    </div>
  );
}
