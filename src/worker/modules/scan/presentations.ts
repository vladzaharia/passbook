import type { PresentationRequest } from '../../../shared/contracts/scan-credentials.ts';
import { grantedBatch } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { consumeSun, sunFreshCheck } from '../nfc/repo-sun.ts';
import type { ScanActor } from './actor.ts';
import { tagReadOf } from './evaluate-tag.ts';
import { authenticateIntent, receipt, reference } from './presentation-commands.ts';
import { kioskTemplate, type PresentationSurface, readReservation } from './presentation-device.ts';
import {
  bindingCheck,
  type PresentationProof,
  presentationChanged,
  verifiedBinding,
} from './presentation-proof.ts';
import { currentReview, reviewOf } from './repo-profile-checks.ts';
import { scanWriteGrant } from './scan-write-grant.ts';
import { verifiedSunId } from './tags-sun.ts';

export {
  authenticateIntent,
  cancelPresentation,
  issueIntent,
  presentationStatus,
} from './presentation-commands.ts';

export async function reservePresentation(
  ctx: ServiceContext,
  actor: ScanActor,
  input: PresentationRequest,
  surface: PresentationSurface = 'staff',
) {
  const { intent, evidence } = input;
  const device = await authenticateIntent(ctx, actor, intent, surface);
  const evidenceDigest = await keyedDigest(
    ctx.env,
    'scan.presentation.evidence',
    JSON.stringify([intent.signature, evidence]),
  );
  const old = await readReservation(ctx, actor, device, intent.idempotencyKey);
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
  const templateId = device.manager
    ? await kioskTemplate(ctx, actor, binding.passId, intent.actionId)
    : undefined;
  if (device.manager && ctx.clock.now() >= device.manager.expiresAt) throw presentationChanged();
  const proof: PresentationProof = {
    ...binding,
    scannerId: device.scannerId,
    sessionId: device.sessionId,
    actorDigest: device.actorDigest,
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
  // The badge and review fences plus the SUN claim exceed one D1 statement.
  // Both grants run in one transaction, before a counter can move.
  const guards = device.manager
    ? [
        scanWriteGrant(ctx, actor, {
          purpose: 'org_mode.scan.presentation',
          now,
          target: proof.passId,
          ...(templateId ? { templateId } : {}),
          checks: [...device.manager.bindingChecks, currentReview(review)],
          codes: { stale: 'TAG_SUN_REPLAY' },
        }),
      ]
    : [];
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.presentation',
    now,
    target: proof.passId,
    tables: ['scan_presentations', 'nfc_tag_sun', 'nfc_tags'],
    checks: [
      ...(device.manager ? [] : [currentReview(review)]),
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
    await grantedBatch(ctx.env.DB, [...guards, g]);
  } catch (error) {
    const raced = await readReservation(ctx, actor, device, intent.idempotencyKey);
    if (raced && raced.evidenceDigest === evidenceDigest) return receipt(ctx, raced);
    if (classifyD1Error(error)?.kind === 'unique') throw presentationChanged();
    throw error;
  }
  return receipt(ctx, { ...proof, evidenceDigest, referenceDigest, state: 'reserved' });
}
