import { Link, useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { scanLine } from '@/shared/copy/scan.ts';
import { Button, DataTable, QueryFailed, StateView } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { useOrgPlan } from '../plan/queries.ts';
import { managedIdAddOn } from './addon-price.ts';
import { useBrands } from './api.ts';
import { brandColumns } from './brand-columns.tsx';
import { type BrandAsk, BrandDialogs } from './brand-dialogs.tsx';
import { BrandsGated } from './brands-gated.tsx';
import { NewBrandDialog } from './new-brand-dialog.tsx';

/** The org row first, then its brands; gated plans get Included from. */
export function BrandsTab({ orgId, canManage }: { orgId: string; canManage: boolean }) {
  const navigate = useNavigate();
  const list = useBrands(orgId);
  const plan = useOrgPlan(orgId);
  const [creating, setCreating] = useState(false);
  const [ask, setAsk] = useState<BrandAsk>(null);
  const preset = plan.data?.preset ?? null;
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const slots = list.data?.pages[0]?.slots;
  const columns = useMemo(
    () =>
      brandColumns({
        orgId,
        canManage,
        onRetire: (brand) => setAsk({ kind: 'retire', brand }),
        onArchive: (brand) => setAsk({ kind: 'archive', brand }),
      }),
    [orgId, canManage],
  );

  if (list.isError && !items.length)
    return (
      <QueryFailed error={list.error} subject="Brands" onRetry={() => list.refetch()} compact />
    );
  if (slots?.limit === 0)
    return <BrandsGated orgId={orgId} preset={preset} canManage={canManage} />;

  const used = slots ? slots.brands + 1 : 0;
  const atLimit = !!slots && slots.limit !== null && used >= slots.limit;
  const addOn = managedIdAddOn(preset);
  const only = items.length === 1;
  const action = !canManage ? null : atLimit ? (
    addOn ? (
      <Button asChild>
        <Link to="/admin/o/$orgId/plan" params={{ orgId }}>
          Add one for {addOn.price}
        </Link>
      </Button>
    ) : (
      <Button asChild variant="outline">
        <Link to="/admin/o/$orgId/plan" params={{ orgId }}>
          Compare plans
        </Link>
      </Button>
    )
  ) : (
    <Button onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      New brand
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-sm text-fg-muted">
          {preset ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-raised py-0.5 pr-2.5 pl-1">
              <PlanIcon id={preset} className="size-5" />
              <span className="font-medium text-fg">
                {PRESET_LABEL[preset as keyof typeof PRESET_LABEL] ?? preset}
              </span>
            </span>
          ) : null}
          {slots?.limit != null ? <span>{`${used} of ${slots.limit} used`}</span> : null}
        </div>
        {action}
      </div>
      <DataTable
        caption="Brands"
        columns={columns}
        data={items}
        getRowId={(b) => b.id ?? 'org'}
        loading={list.isPending}
        stack
        footer={
          items.length ? (
            <span className="px-3 py-2 text-xs text-fg-muted">
              {scanLine(items.length === 1 ? '{n} brand' : '{n} brands', { n: items.length })}
            </span>
          ) : undefined
        }
        empty={<StateView art="wallet" title="No brands" />}
      />
      {only && !list.isPending ? (
        <StateView
          size="panel"
          art="wallet"
          title="One brand so far"
          action={
            canManage && !atLimit ? (
              <Button onClick={() => setCreating(true)}>New brand</Button>
            ) : null
          }
        />
      ) : null}
      <NewBrandDialog
        orgId={orgId}
        open={creating}
        onOpenChange={setCreating}
        onCreated={(brandId) =>
          void navigate({ to: '/admin/o/$orgId/brand/brands/$brandId', params: { orgId, brandId } })
        }
      />
      <BrandDialogs orgId={orgId} ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}
