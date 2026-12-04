import { IncludedFromView } from '../../ui/included-from.tsx';
import type { ConnectorTile } from './connector-tiles.ts';
import { planIncluding } from './included-plan.ts';

/** A connector the org's plan lacks: the plan that includes it, instead of the setup steps. */
export function LockedTileView({
  tile,
  orgId,
  canManage,
}: {
  tile: ConnectorTile;
  orgId: string;
  canManage: boolean;
}) {
  const plan = planIncluding(tile.type);
  if (!plan) return null;
  return (
    <IncludedFromView
      plan={plan}
      line={`${tile.label} is part of ${plan.name}.`}
      canManage={canManage}
      planHref={`/admin/o/${orgId}/plan`}
    />
  );
}
