import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ScanActor, withRole } from './actor.ts';
import type { BadgeChallengeRow } from './repo-badge-challenges.ts';
import { getStaff } from './repo-staff.ts';
import { ROLE_RANK } from './rules.ts';
import { scanEpochsOf, setScanEpochs } from './scan-epochs.ts';
import { challengeInvalid, commitOfChallenge } from './staff-badge-sign-in.ts';

/**
 * The actor for one act approved by a person who is not signed in on the kiosk: their id and current
 * role on the kiosk's own device, with the staff epoch read now. It is built from a grant that was just
 * consumed, lives for that one act and is never stored. Null when the person is gone, disabled, below
 * `minRole`, changed since the grant was issued, or the badge link no longer stands.
 */
export async function oneActApprover(
  ctx: ServiceContext,
  actor: ScanActor,
  row: BadgeChallengeRow,
  minRole: ScanRole,
): Promise<ScanActor | null> {
  const epochs = scanEpochsOf(actor);
  if (!actor.scanner || !epochs?.scanner || !row.staffId) throw challengeInvalid();
  const staff = await getStaff(ctx.env.DB, actor.orgId, row.staffId, actor.mode);
  if (!staff || staff.disabledAt !== null) return null;
  const commit = await commitOfChallenge(ctx, actor, row);
  if (!commit || row.staffAuthEpoch !== staff.authEpoch) return null;
  // The role comes from the same rule as a signed-in session on this device (withRole), not the raw row.
  const approver = withRole(
    { ...actor },
    {
      id: staff.id,
      name: staff.name,
      role: staff.role,
      updatedAt: staff.updatedAt,
      pinResetRequired: false,
      identify: false,
      level: null,
    },
  );
  if (approver.role === null || ROLE_RANK[approver.role] < ROLE_RANK[minRole]) return null;
  setScanEpochs(approver, {
    ...structuredClone(epochs),
    staff: { id: staff.id, auth: staff.authEpoch, oneAct: true },
  });
  return approver;
}
