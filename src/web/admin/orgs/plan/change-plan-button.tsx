import { Button } from '@/web/ui/index.ts';
import { usePlatformOrgPlan, usePublishedCatalogPlans } from './queries.ts';

/** The org page's primary action; unavailable until the plan, and the catalog for a subscriber, load. */
export function ChangePlanButton({ orgId, onClick }: { orgId: string; onClick: () => void }) {
  const plan = usePlatformOrgPlan(orgId);
  const { plans } = usePublishedCatalogPlans();
  const disabled = !plan.data || (plan.data.subscription !== null && !plans);
  return (
    <Button disabled={disabled} onClick={onClick}>
      Change plan
    </Button>
  );
}
