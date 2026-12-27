import type {
  PresentationIntent,
  PresentationReceipt,
  PresentationRequest,
} from '../../../shared/contracts/scan-credentials.ts';
import { exists } from '../../platform/authority-cond.ts';
import { derivedHmacKey, keyedDigest } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import { safeEqual, sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { sharedByReference } from '../carriers/repo-verdicts.ts';
import { consumeSun, sunFreshCheck } from '../nfc/repo-sun.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import type { ScanActor } from './actor.ts';
import { tagReadOf } from './evaluate-tag.ts';
import {
  bindingCheck,
  type PresentationProof,
  presentationChanged,
  type Reservation,
  reservationOf,
  verifiedBinding,
} from './presentation-proof.ts';
import { profileActorDigest, requireProfileScanner } from './profile-scanner.ts';
import { currentReview, reviewOf } from './repo-profile-checks.ts';
import { scanAuthorizedStmt, scanReadAuthority } from './repo-read-authority.ts';
import { scanWriteGrant } from './scan-write-grant.ts';
import { verifiedSunId } from './tags-sun.ts';

async function sign(ctx: ServiceContext, label: 'intent' | 'reference', parts: unknown[]) {
  const key = await derivedHmacKey(ctx.env, `scan.presentation.${label}.v1`);
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes as BufferSource)));
}

async function identity(ctx: ServiceContext, actor: ScanActor) {
  const device = requireProfileScanner(actor);
  if (actor.mode !== 'test' || actor.events) throw presentationChanged();
  const guard = scanAuthorizedStmt(ctx.env.DB, scanReadAuthority(actor, { now: ctx.clock.now() }));
  const row = await guard.first<{ authorized: number }>();
  if (row?.authorized !== 1) throw presentationChanged();
  return { ...device, actorDigest: await profileActorDigest(actor) };
}

export async function issueIntent(
  ctx: ServiceContext,
  actor: ScanActor,
  input: Pick<PresentationIntent, 'actionId' | 'idempotencyKey'>,
) {
  const { actorDigest } = await identity(ctx, actor);
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw presentationChanged();
  const expiresAt = ctx.clock.now() + 90_000;
  const signature = await sign(ctx, 'intent', [
    actorDigest,
    input.idempotencyKey,
    input.actionId,
    expiresAt,
  ]);
  return { ...input, expiresAt, signature };
}

function reference(ctx: ServiceContext, proof: PresentationProof) {
  return sign(ctx, 'reference', [
    proof.id,
    proof.actorDigest,
    proof.operationKey,
    proof.actionId,
    proof.expiresAt,
  ]);
}

async function receipt(ctx: ServiceContext, proof: Reservation): Promise<PresentationReceipt> {
  const presentation = await reference(ctx, proof);
  if (proof.referenceDigest !== (await sha256Hex(presentation))) throw presentationChanged();
  const state =
    proof.state === 'reserved' && proof.expiresAt <= ctx.clock.now() ? 'expired' : proof.state;
  return { state, presentation, expiresAt: proof.expiresAt };
}

export async function presentationStatus(ctx: ServiceContext, actor: ScanActor, operation: string) {
  const device = await identity(ctx, actor);
  const proof = await reservationOf(ctx, actor, operation);
  if (!proof) {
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

export async function cancelPresentation(ctx: ServiceContext, actor: ScanActor, token: string) {
  await identity(ctx, actor);
  const digest = await sha256Hex(token);
  const proof = await reservationOf(ctx, actor, digest, true);
  if (!proof) {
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
) {
  const device = await identity(ctx, actor);
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw presentationChanged();
  const signature = await sign(ctx, 'intent', [
    device.actorDigest,
    intent.idempotencyKey,
    intent.actionId,
    intent.expiresAt,
  ]);
  if (!(await safeEqual(signature, intent.signature))) throw presentationChanged();
  return device;
}

export async function reservePresentation(
  ctx: ServiceContext,
  actor: ScanActor,
  input: PresentationRequest,
) {
  const { intent, evidence } = input;
  const device = await authenticateIntent(ctx, actor, intent);
  const evidenceDigest = await keyedDigest(
    ctx.env,
    'scan.presentation.evidence',
    JSON.stringify([intent.signature, evidence]),
  );
  const old = await reservationOf(ctx, actor, intent.idempotencyKey);
  if (old) {
    if (old.evidenceDigest !== evidenceDigest) throw presentationChanged();
    return receipt(ctx, old);
  }
  const tag = evidence.tag;
  if (
    intent.expiresAt <= ctx.clock.now() ||
    !tag.uid ||
    tag.uidRandom ||
    tag.source === 'keyboard' ||
    !tag.ndef ||
    tag.ndef.type !== 'U' ||
    !tagReadOf(tag, ctx.env) ||
    !(await entitledIn(ctx, actor.orgId, 'nfc', actor.mode, 'secure'))
  )
    throw presentationChanged();
  const verified = await verifiedSunId(ctx, actor, tag);
  if (!('id' in verified) || !('sun' in verified.id) || !verified.id.sun.uidFixed)
    throw presentationChanged();
  const seen = verified.id.sun;
  const now = ctx.clock.now();
  const binding = await verifiedBinding(ctx.env.DB, actor, seen.ref, now);
  if (!binding || intent.expiresAt <= now) throw presentationChanged();
  const review = await reviewOf(ctx.env.DB, actor, binding.passId);
  if (
    !review ||
    review.relationshipId !== binding.relationshipId ||
    review.subjectId !== binding.subjectId ||
    review.policyEpoch !== binding.policyEpoch
  )
    throw presentationChanged();
  const proof: PresentationProof = {
    ...binding,
    ...device,
    orgId: actor.orgId,
    mode: 'test',
    id: ctx.ids.id(),
    eventId: actor.event?.id ?? null,
    actorKey: actor.actorKey,
    operationKey: intent.idempotencyKey,
    actionId: intent.actionId,
    expiresAt: intent.expiresAt,
    keysetId: seen.keysetId,
    keyVersion: seen.keyVersion,
    counter: seen.ctr,
  };
  const referenceDigest = await sha256Hex(await reference(ctx, proof));
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.presentation',
    now,
    target: proof.passId,
    tables: ['scan_presentations', 'nfc_tag_sun', 'nfc_tags'],
    checks: [
      currentReview(review),
      bindingCheck(proof, now),
      ...sunFreshCheck(binding.tagId, seen),
    ],
    codes: { stale: 'TAG_SUN_REPLAY' },
  });
  consumeSun(g, binding.tagId, seen, now);
  g.insertSelect(
    'scan_presentations',
    [
      'id',
      'pass_id',
      'binding_id',
      'binding_revision',
      'tag_id',
      'credential_id',
      'credential_generation',
      'owner_generation',
      'lifecycle_generation',
      'assignment_id',
      'assignment_generation',
      'relationship_id',
      'relationship_generation',
      'subject_id',
      'policy_epoch',
      'scanner_id',
      'session_id',
      'event_id',
      'actor_key',
      'actor_digest',
      'operation_key',
      'action_id',
      'evidence_digest',
      'reference_digest',
      'keyset_id',
      'key_version',
      'counter',
      'created_at',
      'expires_at',
      'state',
    ],
    [
      proof.id,
      proof.passId,
      proof.bindingId,
      proof.bindingRevision,
      proof.tagId,
      proof.credentialId,
      proof.credentialGeneration,
      proof.ownerGeneration,
      proof.lifecycleGeneration,
      proof.assignmentId,
      proof.assignmentGeneration,
      proof.relationshipId,
      proof.relationshipGeneration,
      proof.subjectId,
      proof.policyEpoch,
      proof.scannerId,
      proof.sessionId,
      proof.eventId,
      proof.actorKey,
      proof.actorDigest,
      proof.operationKey,
      proof.actionId,
      evidenceDigest,
      referenceDigest,
      proof.keysetId,
      proof.keyVersion,
      proof.counter,
      now,
      proof.expiresAt,
      'reserved',
    ],
  );
  g.assert('lineage', [exists('scan_presentations', { id: proof.id, state: 'reserved' })]);
  try {
    await g.commit();
  } catch (error) {
    const raced = await reservationOf(ctx, actor, intent.idempotencyKey);
    if (raced && raced.evidenceDigest === evidenceDigest) return receipt(ctx, raced);
    if (classifyD1Error(error)?.kind === 'unique') throw presentationChanged();
    throw error;
  }
  return receipt(ctx, { ...proof, evidenceDigest, referenceDigest, state: 'reserved' });
}
