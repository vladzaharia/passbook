import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { ANY_MANAGER, preparePinReservation } from './staff-pin.ts';

/** The PIN lockout reservation for an approval, or none when there is no PIN to check or the practice PIN answered. */
export function approvalReservation(
  ctx: ServiceContext,
  actor: ScanActor,
  approval: { staffId?: string | null } | undefined,
  approverCount: number,
  guard: Parameters<typeof preparePinReservation>[2],
  practice: unknown,
) {
  if (!approval || practice) return null;
  return preparePinReservation(
    ctx,
    {
      scannerId: actor.scanner?.id ?? actor.actorKey,
      orgId: actor.orgId,
      staffId: approval.staffId ?? ANY_MANAGER,
      ...(approval.staffId ? {} : { testedManagers: approverCount }),
    },
    guard,
  );
}
