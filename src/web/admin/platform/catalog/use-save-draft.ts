import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ENTITLEMENT_KEYS } from '@/shared/contracts/entitlements.ts';
import type { ApiError } from '@/web/lib/errors.ts';
import { toast } from '@/web/ui/index.ts';
import { type ChangedCells, changedUnderEdits } from './draft-conflicts.ts';
import { type CellEdits, editCount, NO_EDITS, placeViolations, toPatch } from './draft-edits.ts';
import { buildMatrix, type CellEdit, isRemove, type Matrix } from './matrix-model.ts';
import { type PatchProblems, readPatchProblems } from './patch-problems.ts';
import {
  type CatalogDraft,
  catalogKeys,
  isCatalogConflict,
  isCatalogNotDraft,
  isPatchInvalid,
  usePatchDraft,
  validateVersion,
} from './queries.ts';
import type { ReviewPhase } from './review-dialog.tsx';

/** Edits that still apply to a reloaded draft: the plan and the feature exist, and the value differs. */
export function rebaseEdits(edits: CellEdits, matrix: Matrix): CellEdits {
  const next: Record<string, Record<string, CellEdit>> = {};
  for (const [plan, keys] of Object.entries(edits)) {
    const col = matrix.plans.findIndex((p) => p.id === plan);
    if (col < 0) continue;
    for (const [key, value] of Object.entries(keys)) {
      if (!(ENTITLEMENT_KEYS as readonly string[]).includes(key)) continue;
      const cell = matrix.areas.flatMap((a) => a.rows).find((r) => r.key === key)?.cells[col];
      const want = isRemove(value) ? undefined : value;
      if (!cell || JSON.stringify(cell.stored) === JSON.stringify(want)) continue;
      next[plan] = { ...next[plan], [key]: value };
    }
  }
  return next;
}

/**
 * Save runs PATCH with If-Match, then validate. The validate route reads the stored draft and takes no
 * body, so it cannot run before the PATCH: the draft is saved first and its violations come back after.
 * A refused save does not reload: Reload is the user's choice, and cells whose stored value changed under
 * an edit come back in `changed` for the user to confirm.
 */
export function useSaveDraft(opts: {
  version: number;
  etag: string;
  /** False once the version is not a draft: nothing is sent. */
  editable: boolean;
  edits: CellEdits;
  matrix: Matrix;
  base: CatalogDraft | undefined;
  onSaved: () => void;
  /** The edits that still apply to the reloaded draft. */
  onReloaded: (rebased: CellEdits) => void;
}) {
  const { version, etag, edits, matrix } = opts;
  const client = useQueryClient();
  const patch = usePatchDraft(version);
  const [phase, setPhase] = useState<ReviewPhase>({ kind: 'review' });
  const [changed, setChanged] = useState<ChangedCells>({});
  const [refused, setRefused] = useState<{ edits: CellEdits; cells: PatchProblems['cells'] }>();

  const save = async () => {
    const body = toPatch(edits);
    if (!body || !opts.editable) return;
    setPhase({ kind: 'saving' });
    setRefused(undefined);
    try {
      await patch.mutateAsync({ etag, patch: body });
    } catch (cause) {
      if (isCatalogNotDraft(cause))
        setPhase({ kind: 'published', version, lost: editCount(edits) });
      else if (isCatalogConflict(cause)) setPhase({ kind: 'conflict' });
      else if (isPatchInvalid(cause)) {
        const problems = readPatchProblems((cause as ApiError).issues, matrix);
        setRefused({ edits, cells: problems.cells });
        setPhase({ kind: 'invalid', problems: problems.list });
      } else {
        setPhase({ kind: 'review' });
        toast.error(cause, 'Could not save the draft');
      }
      return;
    }
    setChanged({});
    opts.onSaved();
    try {
      const result = await client.fetchQuery({
        queryKey: catalogKeys.validate(version),
        queryFn: () => validateVersion(version),
        staleTime: 0,
      });
      const placed = placeViolations(result.violations, matrix);
      if (result.violations.length === 0) {
        toast.success('Draft saved');
        setPhase({ kind: 'review' });
        return 'closed' as const;
      }
      setPhase({ kind: 'result', violations: result.violations, unplaced: placed.unplaced });
    } catch (cause) {
      toast.error(cause, 'Saved, but the draft could not be checked');
      setPhase({ kind: 'review' });
      return 'closed' as const;
    }
    return 'result' as const;
  };

  const reload = async () => {
    await client.refetchQueries({ queryKey: catalogKeys.version(version) });
    const state = client.getQueryState(catalogKeys.version(version));
    if (state?.status === 'error') {
      toast.error(state.error, 'Could not reload the draft');
      return;
    }
    const fresh = client.getQueryData<CatalogDraft>(catalogKeys.version(version));
    if (fresh) {
      const next = buildMatrix({ draft: fresh, base: opts.base, edits: NO_EDITS });
      const rebased = rebaseEdits(edits, next);
      setChanged(changedUnderEdits(rebased, matrix, next));
      opts.onReloaded(rebased);
    }
    setPhase({ kind: 'review' });
  };

  /** Cells the draft refused, while the edits are the ones that were sent. */
  const refusedCells = refused?.edits === edits ? refused.cells : undefined;

  return { phase, setPhase, save, reload, changed, refusedCells, saving: phase.kind === 'saving' };
}
