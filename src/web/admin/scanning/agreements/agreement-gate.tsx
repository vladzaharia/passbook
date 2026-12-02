import { IncludedFromView } from '@/web/ui/included-from.tsx';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { AGREEMENT_COPY } from './copy.ts';

export const AGREEMENT_KEY = 'scanning.kioskWalkIn';

/** The page for an org whose plan lacks kiosk walk-ins: the first plan that has them, and the Plan page. */
export function AgreementsIncluded({
  orgId,
  caps,
}: {
  orgId: string | undefined;
  caps: readonly string[] | undefined;
}) {
  const plan = firstPlan(AGREEMENT_KEY);
  if (!plan) return null;
  return (
    <IncludedFromView
      plan={plan}
      line={AGREEMENT_COPY.includedLine}
      canManage={Boolean(caps?.includes('org:manage'))}
      planHref={orgId ? `/admin/o/${orgId}/plan` : '/admin'}
    />
  );
}
