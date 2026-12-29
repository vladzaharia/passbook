import { useEffect } from 'react';
import { TAG_COPY } from '@/shared/copy/tags.ts';
import { FormField, Input, RadioGroup, SkeletonRows, StateView } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useTagList } from './api.ts';
import { tagName } from './words.ts';

export type AssignMethod = 'scanner' | 'type' | 'spare';

/** A tag ID typed or pasted from a reader; the server checks the format. */
export function TypePanel({
  value,
  onChange,
  error,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
  disabled?: boolean;
}) {
  return (
    <FormField label={TAG_COPY.type.field} error={error} required>
      {(control) => (
        <Input
          {...control}
          value={value}
          autoComplete="off"
          disabled={disabled}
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
  // A capped scan can return an empty page with a cursor: keep going before saying there are none.
  const more = items.length === 0 && query.hasNextPage && !query.isFetchingNextPage;
  const { fetchNextPage } = query;
  useEffect(() => {
    if (more) void fetchNextPage();
  }, [more, fetchNextPage]);
  if (query.isPending || more || query.isFetchingNextPage)
    return <SkeletonRows rows={3} label="Loading tags" />;
  if (query.isError)
    return (
      <QueryFailed error={query.error} subject="Tags" onRetry={() => query.refetch()} compact />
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
