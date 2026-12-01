import { type FormEvent, type MutableRefObject, useEffect, useState } from 'react';
import { type EntitlementValue, entitlementDef } from '@/shared/contracts/entitlements.ts';
import { draftOf, ValueField, valueFromDraft } from '@/web/admin/orgs/features/value-field.tsx';
import { Button } from '@/web/ui/index.ts';
import type { CellIssue } from './draft-edits.ts';
import type { MatrixCell, MatrixPlan, MatrixRow, SetValue } from './matrix-model.ts';

/** The value a plan with none starts from when it is opened. */
function seed(row: MatrixRow, value: EntitlementValue | undefined): EntitlementValue {
  if (value !== undefined) return value;
  const def = entitlementDef(row.key);
  if (def.kind === 'list') return [];
  if (def.kind === 'level') return def.levels[0] ?? '';
  return 0;
}

/** Lets the cell settle an open editor when the pointer leaves it. */
export interface EditorHandle {
  /** True when the editor may close: nothing typed, or the typed value was committed. */
  settle: () => boolean;
}

/** The editor under a cell: the kit control for the feature's kind, Enter commits, Escape cancels. */
export function CellEditor({
  row,
  cell,
  plan,
  issues,
  onCommit,
  onCancel,
  onRevert,
  handle,
  onDirty,
}: {
  row: MatrixRow;
  cell: MatrixCell;
  plan: MatrixPlan;
  issues: readonly CellIssue[];
  onCommit: (value: SetValue) => void;
  onCancel: () => void;
  onRevert: () => void;
  handle: MutableRefObject<EditorHandle | null>;
  onDirty: (dirty: boolean) => void;
}) {
  // The draft cannot write "No limit", so a cell that has it starts with an empty number to replace.
  const [initial] = useState(() => ({
    ...draftOf(row.key, seed(row, cell.value)),
    unlimited: false,
  }));
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | undefined>();
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const was = cell.pending ? cell.storedText : cell.edited ? cell.baseText : undefined;
  const commit = (): boolean => {
    const result = valueFromDraft(row.key, draft);
    if ('error' in result) setError(result.error);
    else if (result.value === null) setError('Enter a whole number, 0 or more.');
    else {
      onCommit(result.value);
      return true;
    }
    return false;
  };
  handle.current = { settle: () => !dirty || commit() };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    commit();
  };
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3"
      aria-label={`${row.label}, ${plan.name}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-fg-strong">{row.label}</span>
        <span className="text-xs text-fg-muted">{plan.name}</span>
      </div>
      <ValueField
        featureKey={row.key}
        draft={draft}
        error={error}
        allowUnlimited={false}
        onChange={(next) => {
          setError(undefined);
          setDraft(next);
        }}
      />
      {was === undefined ? null : <p className="text-xs text-fg-muted">Was {was}</p>}
      {issues.map((i) => (
        <p
          key={i.message}
          role="alert"
          className={i.severity === 'error' ? 'text-xs text-danger' : 'text-xs text-warning'}
        >
          {i.message}
        </p>
      ))}
      <div className="flex items-center justify-end gap-2">
        {cell.pending ? (
          <Button type="button" variant="ghost" onClick={onRevert}>
            Revert
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">Done</Button>
      </div>
    </form>
  );
}
