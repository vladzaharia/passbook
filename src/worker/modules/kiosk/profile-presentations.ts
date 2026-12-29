import type { Check } from '../../platform/authority-checks.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { presentationDevice, readReservation } from '../scan/presentation-device.ts';
import { type PresentationProof, presentationChanged } from '../scan/presentation-proof.ts';
import { reservationChecks } from '../scan/repo-presentation-proof.ts';
import type { KioskManagerProof } from './profile-manager-proof.ts';

export interface KioskPresentationProof extends PresentationProof {
  manager: KioskManagerProof;
}

/** The manager's own device and badge are checked again when the opaque reference is used. */
export async function readKioskPresentation(
  ctx: ServiceContext,
  actor: ScanActor,
  reference: string,
): Promise<KioskPresentationProof> {
  const device = await presentationDevice(ctx, actor, 'kiosk');
  const proof = await readReservation(ctx, actor, device, await sha256Hex(reference), true);
  if (
    !device.manager ||
    proof?.state !== 'reserved' ||
    proof.expiresAt !== device.manager.expiresAt ||
    proof.expiresAt <= ctx.clock.now()
  )
    throw presentationChanged();
  return { ...proof, manager: device.manager };
}

export function kioskPresentationChecks(
  actor: ScanActor,
  proof: KioskPresentationProof,
  now: number,
): Check[] {
  const { manager } = proof;
  if (
    now >= proof.expiresAt ||
    proof.expiresAt !== manager.expiresAt ||
    actor.scanner?.deviceRole !== 'kiosk' ||
    actor.orgId !== proof.orgId ||
    actor.mode !== proof.mode ||
    actor.event?.id !== (proof.eventId ?? undefined) ||
    actor.scanner.id !== proof.scannerId ||
    actor.scanningSession?.id !== proof.sessionId ||
    actor.actorKey !== proof.actorKey ||
    actor.staff?.id !== manager.device.staffId ||
    actor.scanner.staffSince !== manager.device.staffSince
  )
    throw presentationChanged();
  return [...manager.bindingChecks, ...reservationChecks(proof, now)];
}
