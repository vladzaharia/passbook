import { useState } from 'react';
import type { Brand } from '@/shared/contracts/brands.ts';
import { BRAND_MOVE_COPY, fill } from '@/shared/copy/brand-move.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { formatCount } from '@/web/lib/format.ts';
import {
  Callout,
  FormDialog,
  FormField,
  KeyValue,
  Select,
  Skeleton,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { type PassMove, useMoveCount, useStartPassMove } from './move-api.ts';

const COPY = BRAND_MOVE_COPY.move;
const ORG = 'org';
export const brandKey = (b: Pick<Brand, 'id'>) => b.id ?? ORG;

/**
 * Move passes between brands: the identity move with the source brand, an optional template and
 * the target brand. The count comes from the move's own preview.
 */
export function MovePassesDialog({
  open,
  onOpenChange,
  orgId,
  brands,
  from: initialFrom,
  to: initialTo,
  template,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  brands: readonly Brand[];
  from?: string;
  to?: string;
  template?: { id: string; name: string };
}) {
  const [from, setFrom] = useState(initialFrom ?? '');
  const [to, setTo] = useState(initialTo ?? '');
  const start = useStartPassMove();
  const source = brands.find((b) => brandKey(b) === from);
  const target = brands.find((b) => brandKey(b) === to);
  const move: PassMove | null =
    source?.apple && target && from !== to
      ? {
          orgId,
          fromIdentityId: source.apple.identityId,
          ...(source.id ? { brandId: source.id } : {}),
          ...(template ? { templateId: template.id } : {}),
          toBrandId: brandKey(target),
        }
      : null;
  const preview = useMoveCount(open ? move : null);
  const passes = preview.data?.passes;
  const check = useFormErrors({
    ...(!from ? { from: 'Choose a brand.' } : {}),
    ...(!to ? { to: 'Choose a brand.' } : {}),
    ...(from && from === to ? { to: 'Choose another brand.' } : {}),
    ...(source && !source.apple ? { from: fill(COPY.noId, { brand: source.name }) } : {}),
    ...(move && passes === 0 ? { to: COPY.nothing } : {}),
    ...(move && passes === undefined && !preview.isError ? { to: 'Reading the passes.' } : {}),
    ...(preview.isError ? { to: errorMessage(preview.error) } : {}),
  });
  const options = brands.map((b) => ({
    value: brandKey(b),
    label: b.status === 'active' ? b.name : `${b.name} · ${BRAND_MOVE_COPY.select.retiring}`,
  }));
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={COPY.title}
      dirty={from !== (initialFrom ?? '') || to !== (initialTo ?? '')}
      check={check}
      submitLabel={
        passes
          ? fill(passes === 1 ? COPY.confirmOne : COPY.confirm, { n: formatCount(passes) })
          : COPY.title
      }
      busy={start.isPending}
      onSubmit={async () => {
        if (!move) return;
        await start.mutateAsync(move);
        toast.success(COPY.started);
        onOpenChange(false);
      }}
      onClose={() => {
        setFrom(initialFrom ?? '');
        setTo(initialTo ?? '');
      }}
    >
      {template ? <KeyValue items={[{ label: COPY.template, value: template.name }]} /> : null}
      <FormField label={COPY.from} required error={check.errors.from}>
        {(p) => <Select {...p} value={from} onValueChange={setFrom} options={options} />}
      </FormField>
      <FormField label={COPY.to} required error={check.errors.to}>
        {(p) => (
          <Select
            {...p}
            value={to}
            onValueChange={setTo}
            options={options.filter((o) => o.value !== from)}
          />
        )}
      </FormField>
      {move && preview.isPending ? <Skeleton className="h-6 w-full" /> : null}
      <Callout tone="info">{COPY.note}</Callout>
    </FormDialog>
  );
}
