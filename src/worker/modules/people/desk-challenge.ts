import type { DeskChallenge } from '../../../shared/contracts/scan-profile-desk.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { KioskDeskHandoff } from '../kiosk/profile-desk-types.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest, requireProfileScanner } from '../scan/profile-checks.ts';
import { profileOverrideAuthority, profileOverrideHandoff } from '../scan/repo-profile-override.ts';
import {
  deskPermission,
  existingDeskChallenge,
  insertDeskChallenge,
  kioskDeskHandoff,
} from './repo-desk-challenge.ts';

const invalid = () => new ConflictError('Start a new desk handoff.', 'PROFILE_DESK_CHANGED');
export function requireDeskActor(actor: ScanActor, kiosk?: Pick<KioskDeskHandoff, 'manager'>) {
  const device = kiosk
    ? { scannerId: kiosk.manager.device.scannerId, sessionId: kiosk.manager.device.sessionId }
    : requireProfileScanner(actor);
  if (
    kiosk &&
    (actor.scanner?.id !== device.scannerId ||
      actor.scanningSession?.id !== device.sessionId ||
      actor.staff?.id !== kiosk.manager.device.staffId ||
      actor.scanner.deviceRole !== 'kiosk')
  )
    throw new ForbiddenError();
  if (actor.mode !== 'test' || !actor.staff || !['desk', 'manager'].includes(actor.staff.role))
    throw new ForbiddenError();
  return { ...device, staffId: actor.staff.id };
}
async function locator(
  ctx: ServiceContext,
  device: ReturnType<typeof requireDeskActor>,
  key: string,
  actorDigest: string,
) {
  const mac = await derivedHmacKey(ctx.env, 'profile-desk-handoff.v1');
  const text = JSON.stringify([
    device.scannerId,
    device.sessionId,
    device.staffId,
    key,
    actorDigest,
  ]);
  return toBase64Url(
    new Uint8Array(
      await crypto.subtle.sign('HMAC', mac, new TextEncoder().encode(text) as BufferSource),
    ),
  );
}
export async function createDeskChallenge(
  ctx: ServiceContext,
  actor: ScanActor,
  input: DeskChallenge,
  kiosk?: KioskDeskHandoff,
) {
  const device = requireDeskActor(actor, kiosk);
  if (
    kiosk &&
    (input.approval ||
      input.actionId !== kiosk.attempt.actionId ||
      input.admissionOperationKey !== kiosk.attempt.operationKey)
  )
    throw invalid();
  const permission = await deskPermission(ctx.env.DB, actor);
  if (!permission?.mayOpen) throw new ForbiddenError();
  const manager = input.approval
    ? await profileOverrideAuthority(ctx.env.DB, actor, input.approval.overrideId)
    : null;
  if (input.approval && (!manager || manager.expiresAt <= ctx.clock.now())) throw invalid();
  const passId = manager?.passId ?? kiosk?.attempt.passId ?? input.selectedPassId;
  if (!passId || (input.selectedPassId && input.selectedPassId !== passId)) throw invalid();
  const actorDigest = await profileActorDigest(actor);
  const token = await locator(ctx, device, input.idempotencyKey, actorDigest);
  const tokenHash = await sha256Hex(token);
  const prior = await existingDeskChallenge(ctx.env.DB, actor, input.idempotencyKey);
  if (prior) {
    const kioskLinked = await kioskDeskHandoff(ctx.env.DB, actor, prior.id);
    if ((kioskLinked?.attemptId ?? null) !== (kiosk?.attempt.id ?? null)) throw invalid();
    const linked = await profileOverrideHandoff(ctx.env.DB, actor, prior.id);
    if ((linked?.overrideId ?? null) !== (manager?.overrideId ?? null)) throw invalid();
    if (
      prior.passId !== passId ||
      prior.actorDigest !== actorDigest ||
      prior.actionId !== input.actionId ||
      prior.admissionOperationKey !== input.admissionOperationKey ||
      prior.permissionRevision !== permission.revision ||
      prior.tokenHash !== tokenHash ||
      prior.cancelledAt !== null ||
      prior.expiresAt <= ctx.clock.now()
    )
      throw invalid();
    return { challengeId: prior.id, locator: token, expiresAt: prior.expiresAt };
  }
  const challengeId = ctx.ids.id();
  const expiresAt = Math.min(
    ctx.clock.now() + 300_000,
    manager?.expiresAt ?? Infinity,
    kiosk?.manager.expiresAt ?? Infinity,
    kiosk?.attempt.expiresAt ?? Infinity,
  );
  try {
    await insertDeskChallenge(ctx, actor, {
      id: challengeId,
      passId,
      tokenHash,
      actorDigest,
      actionId: input.actionId,
      admissionOperationKey: input.admissionOperationKey,
      key: input.idempotencyKey,
      expiresAt,
      permission,
      manager,
      kiosk,
    });
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    const raced = await existingDeskChallenge(ctx.env.DB, actor, input.idempotencyKey);
    const kioskLinked = raced ? await kioskDeskHandoff(ctx.env.DB, actor, raced.id) : null;
    if ((kioskLinked?.attemptId ?? null) !== (kiosk?.attempt.id ?? null)) throw invalid();
    const linked = raced ? await profileOverrideHandoff(ctx.env.DB, actor, raced.id) : null;
    if (
      (linked?.overrideId ?? null) !== (manager?.overrideId ?? null) ||
      !raced ||
      raced.passId !== passId ||
      raced.actorDigest !== actorDigest ||
      raced.actionId !== input.actionId ||
      raced.admissionOperationKey !== input.admissionOperationKey ||
      raced.permissionRevision !== permission.revision ||
      raced.tokenHash !== tokenHash ||
      raced.cancelledAt !== null ||
      raced.expiresAt <= ctx.clock.now()
    )
      throw invalid();
    return { challengeId: raced.id, locator: token, expiresAt: raced.expiresAt };
  }

  return { challengeId, locator: token, expiresAt };
}
