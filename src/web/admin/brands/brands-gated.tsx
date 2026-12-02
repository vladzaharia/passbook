import { useNavigate } from '@tanstack/react-router';
import { IncludedFromView } from '@/web/ui/included-from.tsx';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { managedIdAddOn } from './addon-price.ts';

const PLAN_BRAND = { id: 'premium', name: 'All Access' } as const;

/** The plan has no brand slots: Included from <plan>, the add-on first where the plan sells one. */
export function BrandsGated({
  orgId,
  preset,
  canManage,
}: {
  orgId: string;
  preset: string | null | undefined;
  canManage: boolean;
}) {
  const navigate = useNavigate();
  const plan = firstPlan('identity.managed') ?? PLAN_BRAND;
  const addOn = managedIdAddOn(preset);
  const planHref = `/admin/o/${orgId}/plan`;
  return (
    <IncludedFromView
      plan={plan}
      line=""
      canManage={canManage}
      planHref={planHref}
      {...(addOn
        ? {
            addOn: {
              label: `Add one for ${addOn.price}`,
              onAdd: () => void navigate({ to: '/admin/o/$orgId/plan', params: { orgId } }),
            },
          }
        : {})}
    />
  );
}
