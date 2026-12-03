import { type FormEvent, type MutableRefObject, useEffect, useState } from 'react';
import { canLimit, type OptionState, sameRead, writeOption } from '@/shared/entitlement-options.ts';
import { Button, FormField, Input, SegmentedControl } from '@/web/ui/index.ts';
import type { EditorHandle } from './cell-editor.tsx';
import type { CellIssue } from './draft-edits.ts';
import type { MatrixCell, MatrixPlan, MatrixRow, SetValue } from './matrix-model.ts';

const recipesOf = (text: string): string[] =>
  text
    .split(/[,\n]/)
    .map((r) => r.trim())
    .filter(Boolean);

/** The editor under an option line's cell: On, Off and for a connector type Limited with its recipes. */
export function OptionEditor({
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
  const line = row.option;
  const read = cell.option?.read;
  const [initial] = useState(() => ({
    state: read?.state ?? 'off',
    recipes: read?.recipes.join(', ') ?? '',
  }));
  const [state, setState] = useState<OptionState>(initial.state);
  const [recipes, setRecipes] = useState(initial.recipes);
  const [error, setError] = useState<string | undefined>();
  const dirty = state !== initial.state || (state === 'limited' && recipes !== initial.recipes);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const was = cell.pending
    ? cell.option?.storedText
    : cell.edited
      ? cell.option?.baseText
      : undefined;
  const commit = (): boolean => {
    if (!line) return false;
    const names = recipesOf(recipes);
    if (state === 'limited' && names.length === 0) {
      setError('Name at least one recipe.');
      return false;
    }
    if (read && sameRead(read, { state, recipes: state === 'limited' ? names : [] })) {
      onCancel();
      return true;
    }
    onCommit(writeOption(line, cell.value, { state, recipes: names }));
    return true;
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
      <SegmentedControl
        label="Value"
        value={state}
        onValueChange={(next) => {
          setError(undefined);
          setState(next);
        }}
        options={[
          { value: 'on', label: 'On' },
          ...(line && canLimit(line) ? [{ value: 'limited' as const, label: 'Limited' }] : []),
          { value: 'off', label: 'Off' },
        ]}
      />
      {state === 'limited' ? (
        <FormField label="Recipes" error={error}>
          {(p) => (
            <Input
              {...p}
              autoCapitalize="off"
              spellCheck={false}
              value={recipes}
              onChange={(e) => {
                setError(undefined);
                setRecipes(e.target.value);
              }}
            />
          )}
        </FormField>
      ) : null}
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
