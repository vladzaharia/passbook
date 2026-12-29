import type {
  PresentationIntent,
  PresentationReceipt,
} from '../../../shared/contracts/scan-credentials.ts';
import { exists } from '../../platform/authority-cond.ts';
import { derivedHmacKey } from '../../platform/crypto.ts';
import { safeEqual, sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { sharedByReference } from '../carriers/repo-verdicts.ts';
import type { ScanActor } from './actor.ts';
import {
  type PresentationSurface,
  presentationDevice,
  readReservation,
} from './presentation-device.ts';
import {
  type PresentationProof,
  presentationChanged,
  type Reservation,
} from './presentation-proof.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

async function sign(ctx: ServiceContext, label: 'intent' | 'reference', parts: unknown[]) {
  const key = await derivedHmacKey(ctx.env, `scan.presentation.${label}.v1`);
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes as BufferSource)));
}

export async function issueIntent(
  ctx: ServiceContext,
  actor: ScanActor,
  input: Pick<PresentationIntent, 'actionId' | 'idempotencyKey'>,
  surface: PresentationSurface = 'staff',
) {
  const { actorDigest, manager } = await presentationDevice(ctx, actor, surface);
  if (manager && input.actionId === 'auto') throw presentationChanged();
  const expiresAt = manager?.expiresAt ?? ctx.clock.now() + 90_000;
  const signature = await sign(ctx, 'intent', [
    actorDigest,
    input.idempotencyKey,
    input.actionId,
    expiresAt,
  ]);
  return { ...input, expiresAt, signature };
}

export function reference(ctx: ServiceContext, proof: PresentationProof) {
  return sign(ctx, 'reference', [
    proof.id,
    proof.actorDigest,
    proof.operationKey,
    proof.actionId,
    proof.expiresAt,
  ]);
}

export async function receipt(
  ctx: ServiceContext,
  proof: Reservation,
): Promise<PresentationReceipt> {
  const presentation = await reference(ctx, proof);
  if (proof.referenceDigest !== (await sha256Hex(presentation))) throw presentationChanged();
  const state =
    proof.state === 'reserved' && proof.expiresAt <= ctx.clock.now() ? 'expired' : proof.state;
  return { state, presentation, expiresAt: proof.expiresAt };
}

export async function presentationStatus(
  ctx: ServiceContext,
  actor: ScanActor,
  operation: string,
  surface: PresentationSurface = 'staff',
) {
  const device = await presentationDevice(ctx, actor, surface, true);
  const proof = await readReservation(ctx, actor, device, operation);
  if (!proof) {
    if (device.manager) throw presentationChanged();
    const verifier = ctx.env.CARRIER_VERIFIER;
    if (!verifier) throw presentationChanged();
    return verifier.reserve({
      orgId: actor.orgId,
      ...device,
      input: { idempotencyKey: operation },
    });
  }
  return receipt(ctx, proof);
}

export async function cancelPresentation(
  ctx: ServiceContext,
  actor: ScanActor,
  token: string,
  surface: PresentationSurface = 'staff',
) {
  const device = await presentationDevice(ctx, actor, surface, true);
  const digest = await sha256Hex(token);
  const proof = await readReservation(ctx, actor, device, digest, true);
  if (!proof) {
    if (device.manager) throw presentationChanged();
    const shared = await sharedByReference(ctx, actor, digest);
    if (!shared) throw presentationChanged();
    const now = ctx.clock.now();
    const state = shared.state === 'reserved' && shared.expiresAt <= now ? 'expired' : shared.state;
    if (state !== 'reserved') return { state, presentation: token, expiresAt: shared.expiresAt };
    const grant = scanWriteGrant(ctx, actor, {
      purpose: 'org_mode.scan.presentation_cancel',
      now,
      target: shared.passId,
      tables: ['shared_sun_verdicts'],
    });
    grant.update('shared_sun_verdicts', {
      where: { id: shared.id, state: 'reserved' },
      set: { state: 'cancelled', consumed_at: now },
    });
    grant.assert('lineage', [exists('shared_sun_verdicts', { id: shared.id, state: 'cancelled' })]);
    await grant.commit();
    return { state: 'cancelled' as const, presentation: token, expiresAt: shared.expiresAt };
  }
  if (proof.state !== 'reserved' || proof.expiresAt <= ctx.clock.now()) return receipt(ctx, proof);
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.presentation_cancel',
    now,
    target: proof.passId,
    checks: device.manager?.bindingChecks ?? [],
    tables: ['scan_presentations'],
  });
  g.update('scan_presentations', {
    where: { id: proof.id, state: 'reserved' },
    set: { state: 'cancelled', consumed_at: now },
  });
  g.assert('lineage', [exists('scan_presentations', { id: proof.id, state: 'cancelled' })]);
  await g.commit();
  return receipt(ctx, { ...proof, state: 'cancelled' });
}

export async function authenticateIntent(
  ctx: ServiceContext,
  actor: ScanActor,
  intent: PresentationIntent,
  surface: PresentationSurface = 'staff',
) {
  const device = await presentationDevice(ctx, actor, surface);
  if (
    device.manager &&
    (intent.actionId === 'auto' || intent.expiresAt !== device.manager.expiresAt)
  )
    throw presentationChanged();
  const signature = await sign(ctx, 'intent', [
    device.actorDigest,
    intent.idempotencyKey,
    intent.actionId,
    intent.expiresAt,
  ]);
  if (!(await safeEqual(signature, intent.signature))) throw presentationChanged();
  return device;
}
