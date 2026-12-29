import type { Grant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { exists, type GrantCond } from '../../platform/authority-cond.ts';
import { findReservation, reservationChecks } from './repo-presentation-proof.ts';

export { bindingCheck, verifiedBinding } from './repo-presentation-proof.ts';

import { ConflictError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { profileActorDigest, requireProfileScanner } from './profile-scanner.ts';

export const presentationChanged = () =>
  new ConflictError('Start a new presentation.', 'PRESENTATION_CHANGED');

export interface PresentationProof {
  id: string;
  orgId: string;
  mode: 'test';
  passId: string;
  bindingId: string;
  bindingRevision: number;
  tagId: string;
  credentialId: string;
  credentialGeneration: number;
  ownerGeneration: number;
  lifecycleGeneration: number;
  assignmentId: string;
  assignmentGeneration: number;
  relationshipId: string;
  relationshipGeneration: number;
  subjectId: string;
  policyEpoch: number;
  scannerId: string;
  sessionId: string;
  eventId: string | null;
  actorKey: string;
  actorDigest: string;
  operationKey: string;
  actionId: string;
  expiresAt: number;
  keysetId: string;
  keyVersion: number;
  counter: number;
}

export interface Reservation extends PresentationProof {
  state: 'reserved' | 'cancelled' | 'used';
  evidenceDigest: string;
  referenceDigest: string;
}

export async function reservationOf(
  ctx: ServiceContext,
  actor: ScanActor,
  operation: string,
  byReference = false,
) {
  const device = requireProfileScanner(actor);
  if (actor.mode !== 'test' || actor.events) throw presentationChanged();
  const digest = await profileActorDigest(actor);
  return findReservation(ctx.env.DB, actor, device, digest, operation, byReference);
}

export async function readPresentation(
  ctx: ServiceContext,
  actor: ScanActor,
  reference: string,
): Promise<PresentationProof> {
  const proof = await reservationOf(ctx, actor, await sha256Hex(reference), true);
  if (proof?.state !== 'reserved' || proof.expiresAt <= ctx.clock.now())
    throw presentationChanged();
  return proof;
}

export function presentationChecks(
  actor: ScanActor,
  proof: PresentationProof,
  now: number,
): Check[] {
  const device = requireProfileScanner(actor);
  if (
    actor.mode !== proof.mode ||
    actor.orgId !== proof.orgId ||
    actor.event?.id !== (proof.eventId ?? undefined) ||
    device.scannerId !== proof.scannerId ||
    device.sessionId !== proof.sessionId ||
    actor.actorKey !== proof.actorKey
  )
    throw presentationChanged();
  return reservationChecks(proof, now);
}

export function consumePresentation(
  g: Grant,
  proof: PresentationProof,
  now: number,
  won?: GrantCond[],
) {
  g.update('scan_presentations', {
    where: { id: proof.id, pass_id: proof.passId, state: 'reserved' },
    set: { state: 'used', consumed_at: now },
    ...(won ? { when: won } : {}),
  });
  g.assert(
    'lineage',
    [exists('scan_presentations', { id: proof.id, state: 'used', consumed_at: now })],
    won ? { when: won } : {},
  );
}
