import type { Mode } from '../../../shared/contracts/common.ts';
import { type Check, rowIs } from '../../platform/authority-checks.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanActorChecks } from '../scan/authority-checks.ts';
import { fenceOfBadge } from '../scan/repo-badge-fence.ts';
import { scanEpochsOf } from '../scan/scan-epochs.ts';
import { badgeBindingChecks } from '../scan/staff-binding.ts';

/** Private proof derived from the kiosk's authenticated staff binding, never from a request body. */
export interface KioskManagerProof {
  orgId: string;
  mode: Mode;
  role: 'manager';
  expiresAt: number;
  device: {
    scannerId: string;
    sessionId: string;
    sessionConfigEpoch: number;
    staffId: string;
    staffSince: number;
    staffAuthEpoch: number;
    badgeId: string;
    badgePassId: string;
    badgeCredentialGeneration: number;
    badgeLifecycleGeneration: number;
  };
  checks: Check[];
  /** Additional facts for a scanWriteGrant, which already checks the actor. */
  bindingChecks: Check[];
}

export async function kioskManagerProof(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<KioskManagerProof> {
  const scanner = actor.scanner;
  const session = actor.scanningSession;
  const epochs = scanEpochsOf(actor);
  const now = ctx.clock.now();
  if (
    actor.principal !== 'scanner' ||
    actor.mode !== 'test' ||
    actor.terminal ||
    actor.apiKeyId ||
    actor.invalidScannerScope ||
    scanner?.deviceRole !== 'kiosk' ||
    session?.status !== 'active' ||
    actor.role !== 'manager' ||
    actor.staff?.role !== 'manager' ||
    actor.staff.pinResetRequired ||
    scanner.staffVia !== 'badge' ||
    scanner.staffPinKind !== 'personal' ||
    !scanner.staffBadgeId ||
    scanner.staffSince === null ||
    scanner.staffSince > now ||
    scanner.staffSince + 60_000 <= now ||
    scanner.staffAuthEpoch === null ||
    scanner.staffBadgeCredentialGeneration === null ||
    scanner.staffBadgeLifecycleGeneration === null ||
    !epochs?.session ||
    epochs.session.id !== session.id ||
    epochs.staff?.id !== actor.staff.id ||
    epochs.staff.oneAct ||
    epochs.staff.auth !== scanner.staffAuthEpoch
  )
    throw new ForbiddenError();
  const badge = await fenceOfBadge(ctx, actor, scanner.staffBadgeId, 0);
  if (
    !badge ||
    badge.staffId !== actor.staff.id ||
    badge.staffEpoch !== scanner.staffAuthEpoch ||
    badge.credentialGeneration !== scanner.staffBadgeCredentialGeneration ||
    badge.lifecycleGeneration !== scanner.staffBadgeLifecycleGeneration
  )
    throw new ForbiddenError();
  const device = {
    scannerId: scanner.id,
    sessionId: session.id,
    sessionConfigEpoch: epochs.session.config,
    staffId: actor.staff.id,
    staffSince: scanner.staffSince,
    staffAuthEpoch: scanner.staffAuthEpoch,
    badgeId: scanner.staffBadgeId,
    badgePassId: badge.passId,
    badgeCredentialGeneration: scanner.staffBadgeCredentialGeneration,
    badgeLifecycleGeneration: scanner.staffBadgeLifecycleGeneration,
  };
  const bindingChecks = [
    rowIs(
      'scanners',
      scanner.id,
      {
        device_role: 'kiosk',
        staff_id: device.staffId,
        staff_since: device.staffSince,
        staff_auth_epoch: device.staffAuthEpoch,
        staff_via: 'badge',
        staff_pin_kind: 'personal',
        staff_badge_id: device.badgeId,
        staff_badge_credential_generation: device.badgeCredentialGeneration,
        staff_badge_lifecycle_generation: device.badgeLifecycleGeneration,
      },
      'staff',
    ),
    rowIs(
      'scan_staff',
      device.staffId,
      { role: 'manager', auth_epoch: device.staffAuthEpoch, disabled_at: null },
      'staff',
    ),
    ...badgeBindingChecks(scanner, badge.passId),
  ];
  return {
    orgId: actor.orgId,
    mode: actor.mode,
    role: 'manager',
    expiresAt: device.staffSince + 60_000,
    device,
    bindingChecks,
    checks: [...scanActorChecks(actor, { now }), ...bindingChecks],
  };
}
