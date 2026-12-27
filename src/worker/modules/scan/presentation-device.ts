import { rowIs } from '../../platform/authority-checks.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { kioskSettingsOf } from '../kiosk/lookup-gate.ts';
import { type KioskManagerProof, kioskManagerProof } from '../kiosk/profile-manager-proof.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import type { ScanActor } from './actor.ts';
import { presentationChanged } from './presentation-proof.ts';
import { profileActorDigest, requireProfileScanner } from './profile-scanner.ts';
import { pausedAtOf } from './repo-device-pause.ts';
import { candidateById } from './repo-lookup.ts';
import { findReservation } from './repo-presentation-proof.ts';
import { scanAuthorizedStmt, scanReadAuthority } from './repo-read-authority.ts';
import { foundOf } from './resolve.ts';
import { defaultAction } from './resolve-outcome.ts';

export type PresentationSurface = 'staff' | 'kiosk';

interface PresentationDevice {
  scannerId: string;
  sessionId: string;
  actorDigest: string;
  manager?: KioskManagerProof;
}

export async function presentationDevice(
  ctx: ServiceContext,
  actor: ScanActor,
  surface: PresentationSurface,
  cleanup = false,
): Promise<PresentationDevice> {
  if (actor.mode !== 'test' || actor.events) throw presentationChanged();
  const manager = surface === 'kiosk' ? await kioskManagerProof(ctx, actor) : undefined;
  const device = manager?.device ?? requireProfileScanner(actor);
  if (!cleanup && !profileEnabledForScanner(ctx, 'views', actor)) throw presentationChanged();
  if (manager) {
    const settings = kioskSettingsOf(actor);
    if (
      !settings?.entries.pass ||
      settings.direction === 'out' ||
      (await pausedAtOf(ctx.env.DB, actor.orgId, actor.mode, device.scannerId)) !== null
    )
      throw new ForbiddenError();
    manager.bindingChecks.push(rowIs('scanners', device.scannerId, { paused_at: null }, 'config'));
  }
  const guard = scanAuthorizedStmt(ctx.env.DB, scanReadAuthority(actor, { now: ctx.clock.now() }));
  const row = await guard.first<{ authorized: number }>();
  if (row?.authorized !== 1) throw presentationChanged();
  const digest = await profileActorDigest(actor);
  // Keep the actual kiosk actor and bind each reservation to the exact named badge session.
  const actorDigest = manager
    ? await sha256Hex(JSON.stringify(['kiosk.staff.presentation.v1', digest, manager.device]))
    : digest;
  return {
    scannerId: device.scannerId,
    sessionId: device.sessionId,
    actorDigest,
    ...(manager ? { manager } : {}),
  };
}

export function readReservation(
  ctx: ServiceContext,
  actor: ScanActor,
  device: PresentationDevice,
  operation: string,
  byReference = false,
) {
  return findReservation(ctx.env.DB, actor, device, device.actorDigest, operation, byReference);
}

export async function kioskTemplate(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  actionId: string,
) {
  const candidate = await candidateById(ctx.env.DB, actor.orgId, passId, 'test');
  const found = candidate && (await foundOf(ctx, candidate, actor));
  const action = found && defaultAction(actor, found.scan);
  if (
    !found?.liveCandidate?.profileRequired ||
    action?.kind !== 'check_in' ||
    action.id !== actionId
  )
    throw presentationChanged();
  return found.pass.templateId;
}
