import { Button } from '@/web/ui/index.ts';
import { useOrgFeatures } from '../features/queries.ts';
import { usePlatformOrgPlan, usePublishedCatalogPlans } from './queries.ts';

/** The org page's primary action; unavailable until the plan, its features, and the catalog for a subscriber, load. */
export function ChangePlanButton({ orgId, onClick }: { orgId: string; onClick: () => void }) {
  const plan = usePlatformOrgPlan(orgId);
  const features = useOrgFeatures(orgId);
  const { plans } = usePublishedCatalogPlans();
  const disabled = !plan.data || !features.data || (plan.data.subscription !== null && !plans);
  return (
    <Button disabled={disabled} onClick={onClick}>
      Change plan
    </Button>
  );
}
