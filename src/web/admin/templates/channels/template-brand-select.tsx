import { useMemo, useState } from 'react';
import { BRAND_MOVE_COPY, fill } from '@/shared/copy/brand-move.ts';
import { formatCount } from '../../../lib/format.ts';
import { Button, FormField, Select, toast } from '../../../ui/index.ts';
import { useBrands } from '../../brands/api.ts';
import { useCanMovePasses, useMoveCount } from '../../brands/move-api.ts';
import { brandKey, MovePassesDialog } from '../../brands/move-passes-dialog.tsx';
import { useTemplate } from '../api.ts';
import { useBrandPreview, useLiveBrands, useSetTemplateBrand } from './brand-api.ts';
import { BrandChangeDialog } from './brand-change-dialog.tsx';

const COPY = BRAND_MOVE_COPY;

/**
 * The template's draft brand. A change opens a confirm with the preview's count of Live passes that
 * stay; after a Live release carries it, the stay line offers Move.
 */
export function TemplateBrandSelect({
  templateId,
  orgId,
  canEdit,
}: {
  templateId: string;
  orgId: string;
  canEdit: boolean;
}) {
  const template = useTemplate(templateId, orgId);
  const brands = useBrands(orgId);
  const list = useMemo(() => brands.data?.pages.flatMap((p) => p.items) ?? [], [brands.data]);
  const set = useSetTemplateBrand(templateId);
  const canMove = useCanMovePasses();
  const brandsNow = useLiveBrands(templateId, orgId);
  const current = template.data?.brandId ?? null;
  const [next, setNext] = useState<string | null>();
  const [moving, setMoving] = useState<{ from?: string; to: string } | null>(null);
  const nextId = next === undefined || next === 'org' ? null : next;
  const confirm = useBrandPreview(templateId, nextId, next !== undefined);
  // Passes left on the brand an earlier release carried: the move's own count, a platform read.
  const left = brandsNow?.left;
  const leftBrand = left === undefined ? undefined : list.find((b) => b.id === left);
  const stayMove =
    canMove && leftBrand?.apple && brandsNow
      ? {
          orgId,
          fromIdentityId: leftBrand.apple.identityId,
          ...(leftBrand.id ? { brandId: leftBrand.id } : {}),
          templateId,
          toBrandId: brandsNow.live ?? 'org',
        }
      : null;
  const stay = useMoveCount(stayMove);
  const name = (id: string | null) => list.find((b) => b.id === id)?.name ?? '';
  if (!template.data || list.length < 2) return null;
  const stays = stay.data?.passes ?? 0;
  const fromName = leftBrand?.name ?? '';
  const live = brandsNow?.live ?? null;
  const options = list.map((b) => ({
    value: brandKey(b),
    label:
      b.status === 'active'
        ? b.name
        : `${b.name} · ${b.status === 'retiring' ? COPY.select.retiring : COPY.select.archived}`,
    disabled: b.status !== 'active' && b.id !== current,
  }));
  const count = confirm.data?.livePassesStay ?? 0;
  const lines = [
    count > 0
      ? fill(COPY.change.body, { to: name(nextId), n: formatCount(count), from: name(live) })
      : fill(COPY.change.bodyNone, { to: name(nextId) }),
  ];
  const apply = async (move: boolean) => {
    await set.mutateAsync(nextId);
    toast.success(COPY.change.done);
    if (move) setMoving({ from: brandKey({ id: live }), to: brandKey({ id: nextId }) });
  };
  return (
    <div className="mb-4 flex flex-col gap-3">
      <FormField label={COPY.select.label} className="max-w-sm">
        {(p) => (
          <Select
            {...p}
            value={current ?? 'org'}
            disabled={!canEdit || set.isPending}
            options={options}
            onValueChange={(v) => v !== (current ?? 'org') && setNext(v === 'org' ? null : v)}
          />
        )}
      </FormField>
      {stays > 0 ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-fg-muted">
          <span>
            {fill(stays === 1 ? COPY.stay.lineOne : COPY.stay.line, {
              n: formatCount(stays),
              from: fromName,
            })}
          </span>
          {canMove && canEdit ? (
            <Button
              variant="link"
              size="sm"
              onClick={() =>
                setMoving({
                  ...(left === undefined ? {} : { from: brandKey({ id: left }) }),
                  to: brandKey({ id: live }),
                })
              }
            >
              {COPY.stay.move}
            </Button>
          ) : null}
        </p>
      ) : null}
      <BrandChangeDialog
        open={next !== undefined}
        onOpenChange={(open) => !open && setNext(undefined)}
        line={confirm.isPending ? '' : (lines[0] ?? '')}
        loading={confirm.isPending || set.isPending}
        canMove={canMove && count > 0}
        onChange={apply}
      />
      {moving ? (
        <MovePassesDialog
          open
          onOpenChange={(o) => !o && setMoving(null)}
          orgId={orgId}
          brands={list}
          {...(moving.from ? { from: moving.from } : {})}
          to={moving.to}
          template={{ id: templateId, name: template.data.name }}
        />
      ) : null}
    </div>
  );
}
