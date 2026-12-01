import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ENTITLEMENT_KEYS } from '@/shared/contracts/entitlements.ts';
import { toast } from '@/web/ui/index.ts';
import { type CellEdits, placeViolations, toPatch } from './draft-edits.ts';
import type { Matrix } from './matrix-model.ts';
import {
  type CatalogDraft,
  catalogKeys,
  isCatalogConflict,
  usePatchDraft,
  validateVersion,
} from './queries.ts';
import type { ReviewPhase } from './review-dialog.tsx';

/** Edits that still apply to a reloaded draft: the plan and the feature exist, and the value differs. */
export function rebaseEdits(edits: CellEdits, matrix: Matrix): CellEdits {
  const next: Record<string, Record<string, CellEdits[string][string]>> = {};
  for (const [plan, keys] of Object.entries(edits)) {
    const col = matrix.plans.findIndex((p) => p.id === plan);
    if (col < 0) continue;
    for (const [key, value] of Object.entries(keys)) {
      if (!(ENTITLEMENT_KEYS as readonly string[]).includes(key)) continue;
      const cell = matrix.areas.flatMap((a) => a.rows).find((r) => r.key === key)?.cells[col];
      if (!cell || JSON.stringify(cell.stored) === JSON.stringify(value ?? undefined)) continue;
      next[plan] = { ...next[plan], [key]: value as CellEdits[string][string] };
    }
  }
  return next;
}

/**
 * Save runs PATCH with If-Match, then validate. The validate route reads the stored draft and takes no
 * body, so it cannot run before the PATCH: the draft is saved first and its violations come back after.
 */
export function useSaveDraft(opts: {
  version: number;
  etag: string;
  edits: CellEdits;
  matrix: Matrix;
  onSaved: () => void;
  /** The draft as reloaded after a conflict; the caller keeps what still applies of its edits. */
  onReloaded: (fresh: CatalogDraft) => void;
}) {
  const { version, etag, edits, matrix } = opts;
  const client = useQueryClient();
  const patch = usePatchDraft(version);
  const [phase, setPhase] = useState<ReviewPhase>({ kind: 'review' });

  const save = async () => {
    const body = toPatch(edits);
    if (!body) return;
    setPhase({ kind: 'saving' });
    try {
      await patch.mutateAsync({ etag, patch: body });
    } catch (cause) {
      if (isCatalogConflict(cause)) setPhase({ kind: 'conflict' });
      else {
        setPhase({ kind: 'review' });
        toast.error(cause, 'Could not save the draft');
      }
      return;
    }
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
    const fresh = client.getQueryData<CatalogDraft>(catalogKeys.version(version));
    if (fresh) opts.onReloaded(fresh);
    setPhase({ kind: 'review' });
  };

  return { phase, setPhase, save, reload, saving: phase.kind === 'saving' };
}
