import { STATE_COPY } from '@/shared/copy/states.ts';
import { TAG_COPY } from '@/shared/copy/tags.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { Button, FormField, Input, RadioGroup, SkeletonRows, StateView } from '@/web/ui/index.ts';
import { useTagList } from './api.ts';
import { tagName } from './words.ts';

export type AssignMethod = 'scanner' | 'type' | 'spare';

/** A tag ID typed or pasted from a reader; the server checks the format. */
export function TypePanel({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}) {
  return (
    <FormField label={TAG_COPY.type.field} error={error}>
      {(control) => (
        <Input
          {...control}
          value={value}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="font-mono"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </FormField>
  );
}

/** The org's unassigned tags this pass's policy takes, to pick one. */
export function SparePanel({
  orgId,
  passId,
  binding,
  value,
  onChange,
}: {
  orgId: string;
  passId: string;
  binding: 'pass' | 'user';
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  const query = useTagList(orgId, 'spare', undefined, { passId, binding });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  if (query.isPending) return <SkeletonRows rows={3} label="Loading tags" />;
  if (query.isError)
    return (
      <StateView
        size="inline"
        state="failed"
        alert
        title={STATE_COPY.errorTitle}
        line={errorMessage(query.error)}
        action={
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {STATE_COPY.retry}
          </Button>
        }
      />
    );
  if (items.length === 0)
    return <StateView size="inline" art="badge" title={TAG_COPY.spare.empty} />;
  return (
    <RadioGroup
      legend={TAG_COPY.spare.title}
      value={value}
      onValueChange={onChange}
      options={items.map((t) => ({
        value: t.id,
        label: tagName(t),
        hint: `•• ${t.hint}`,
      }))}
    />
  );
}
