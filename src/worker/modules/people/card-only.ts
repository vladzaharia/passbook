import { meets } from '../../../shared/contracts/assurance.ts';
import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import {
  type CardOnlyInput,
  type CardOnlyNotice,
  type CardOnlySave,
  type CardOnlyView,
  CardOutputs,
  type CardValues,
  CardValuesSchema,
} from '../../../shared/contracts/scan-card-only.ts';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  keyedDigest,
  loadKekRing,
} from '../../platform/crypto.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { KioskDeskOpen } from '../kiosk/profile-desk-types.ts';
import { readKioskPresentation } from '../kiosk/profile-presentations.ts';
import { kioskFreshCardRead } from '../kiosk/repo-profile-desk-card.ts';
import { readableUid, tagRef } from '../nfc/tag-ref.ts';
import type { ScanActor } from '../scan/actor.ts';
import { mayIdentify } from '../scan/identify-scope.ts';
import { readPresentation } from '../scan/presentation-proof.ts';
import { profileActorDigest, requireProfileScanner } from '../scan/profile-scanner.ts';
import { reviewOf } from '../scan/repo-profile-checks.ts';
import { profileManagerCase, profileOverrideAuthority } from '../scan/repo-profile-override.ts';
import { scanEpochsOf } from '../scan/scan-epochs.ts';
import { profileEnabledForScanner } from './profile-rollout.ts';
import { commitCardReview, freshCardRead } from './repo-card-write.ts';
import { deskPermission } from './repo-desk-challenge.ts';
import { deskProofForDevice, existingDeskCase } from './repo-desk-open.ts';
import { resolveCaseOf } from './repo-desk-resolve-read.ts';
import { localRecord, matchingCard } from './repo-exceptions.ts';
import { staffStopCaseOf } from './repo-profile-stop.ts';

const changed = () => new ConflictError('Start a new card review.', 'CARD_REVIEW_CHANGED');

export function requireCardManager(actor: ScanActor, kiosk?: KioskDeskOpen) {
  const device = kiosk
    ? {
        scannerId: kiosk.handoff.manager.device.scannerId,
        sessionId: kiosk.handoff.manager.device.sessionId,
      }
    : requireProfileScanner(actor);
  const staff = scanEpochsOf(actor)?.staff;
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    actor.role !== 'manager' ||
    actor.staff?.role !== 'manager' ||
    actor.staff.pinResetRequired ||
    !staff ||
    staff.oneAct ||
    staff.id !== actor.staff.id ||
    (!kiosk && !mayIdentify(actor)) ||
    (kiosk &&
      (actor.scanner?.deviceRole !== 'kiosk' ||
        actor.scanner.id !== device.scannerId ||
        actor.scanningSession?.id !== device.sessionId ||
        actor.staff?.id !== kiosk.handoff.manager.device.staffId)) ||
    (actor.staff.level && !meets(actor.staff.level, 'medium'))
  )
    throw new ForbiddenError();
  return { ...device, staffId: staff.id };
}

async function prepare(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyInput,
  kiosk?: KioskDeskOpen,
) {
  const device = requireCardManager(actor, kiosk);
  if (!profileEnabledForScanner(ctx, 'views', actor)) throw changed();
  const now = ctx.clock.now();
  const digest = await profileActorDigest(actor);
  const db = ctx.env.DB;
  const scope = await resolveCaseOf(db, actor, input.caseId, input.presentationId, digest, now);
  if (
    !scope ||
    scope.revision !== input.expectedRevision ||
    scope.admissionOperationKey === input.idempotencyKey
  )
    throw changed();
  const marker = await profileManagerCase(db, actor, scope.id);
  const manager = marker
    ? await profileOverrideAuthority(db, actor, marker.overrideId, scope.id)
    : null;
  if (
    marker &&
    (!manager?.mayCard ||
      manager.sourceKind !== 'local' ||
      manager.expiresAt <= now ||
      manager.passId !== scope.passId ||
      manager.operationKey !== input.idempotencyKey ||
      input.evidence.kind !== 'sun')
  )
    throw changed();
  const [row, permission, proof] = await Promise.all([
    reviewOf(db, actor, scope.passId),
    deskPermission(db, actor),
    deskProofForDevice(db, actor, scope.challengeId),
  ]);
  const stop =
    marker && row?.suppressed !== 1 ? await staffStopCaseOf(db, actor, scope.id, now) : null;
  if (
    !row ||
    (row.suppressed !== 1 && !stop) ||
    row.requestId !== scope.requestId ||
    !permission?.mayOpen ||
    !permission.mayCard ||
    !proof ||
    proof.id !== scope.proofId ||
    proof.permissionRevision !== permission.revision ||
    proof.actorDigest !== digest ||
    proof.expiresAt <= now ||
    proof.relationshipId !== row.relationshipId ||
    proof.relationshipGeneration !== row.relationshipGeneration ||
    proof.policyEpoch !== row.policyEpoch ||
    proof.ownerGeneration !== row.ownerGeneration ||
    proof.lifecycleGeneration !== row.lifecycleGeneration ||
    proof.credentialGeneration !== row.credentialGeneration ||
    proof.checkRevision !== (row.checkRevision ?? 0) ||
    proof.actorUserId !== row.actorUserId ||
    proof.recoveryEpoch !== row.recoveryEpoch ||
    proof.profileRevision !== row.profileRevision ||
    proof.accessRevision !== row.userAccessRevision ||
    !(await existingDeskCase(db, actor, proof, scope.openKey, digest, now))
  )
    throw changed();
  const policy = ProfileSharingPolicySchema.parse(JSON.parse(row.terms));
  if (
    !policy.cardOnly ||
    policy.purpose !== 'day_pass_eligibility' ||
    policy.cardOnly.notAfter <= now ||
    !['staff', 'front-desk', 'manager', `session/${device.sessionId}`].includes(policy.audienceId)
  )
    throw changed();
  if (kiosk && (input.evidence.kind === 'basic') !== !!kiosk.basic) throw changed();
  const sun =
    input.evidence.kind === 'sun'
      ? kiosk
        ? await readKioskPresentation(ctx, actor, input.evidence.presentation)
        : await readPresentation(ctx, actor, input.evidence.presentation)
      : null;
  if (
    kiosk?.presentation &&
    sun &&
    (sun.id === kiosk.presentation.id ||
      sun.bindingId !== kiosk.presentation.bindingId ||
      sun.bindingRevision !== kiosk.presentation.bindingRevision ||
      sun.assignmentId !== kiosk.presentation.assignmentId ||
      sun.assignmentGeneration !== kiosk.presentation.assignmentGeneration ||
      sun.credentialId !== kiosk.presentation.credentialId ||
      sun.credentialGeneration !== kiosk.presentation.credentialGeneration)
  )
    throw changed();
  const uid = input.evidence.kind === 'basic' ? readableUid(input.evidence) : null;
  if (!sun && !uid) throw changed();
  const card = await matchingCard(
    db,
    actor,
    row,
    sun ? { bindingId: sun.bindingId } : await tagRef(ctx.env, actor.orgId, 'test', uid as string),
  );
  if (!card || (kiosk?.basic && kiosk.basic.bindingId !== card.bindingId)) throw changed();
  if (
    sun &&
    (sun.passId !== scope.passId ||
      sun.subjectId !== row.subjectId ||
      sun.relationshipId !== row.relationshipId ||
      sun.relationshipGeneration !== row.relationshipGeneration ||
      sun.assignmentId !== card.assignmentId ||
      sun.assignmentGeneration !== card.generation ||
      sun.credentialId !== card.credentialId ||
      sun.policyEpoch !== row.policyEpoch ||
      sun.operationKey !== input.idempotencyKey ||
      sun.actionId !== scope.actionId ||
      (!manager && !(await freshCardRead(db, actor, scope.id, sun.id))))
  )
    throw changed();
  if (
    kiosk?.presentation &&
    sun &&
    !(await kioskFreshCardRead(db, actor, scope.id, kiosk.presentation.id, sun.id))
  )
    throw changed();
  const record = await localRecord(db, actor, row, card, now);
  const expiresAt = Math.min(
    policy.cardOnly.notAfter,
    actor.event?.closesAt ?? Infinity,
    record?.expiresAt ??
      scope.createdAt + 1000 * Math.min(policy.durationSeconds, policy.cardOnly.maxDurationSeconds),
  );
  if (expiresAt <= now) throw changed();
  const presentation = await sha256Hex(
    JSON.stringify([
      'card-review-v1',
      scope.id,
      scope.revision,
      digest,
      card.bindingId,
      card.assignmentId,
      card.generation,
      card.credentialId,
      scope.actionId,
      input.idempotencyKey,
      sun?.id,
      record?.id,
      expiresAt,
    ]),
  );
  const notice: CardOnlyNotice = {
    caseId: scope.id,
    presentation,
    recipient: policy.recipient,
    purpose: policy.purpose,
    outputs: policy.outputs.map((value) => CardOutputs.parse(value)),
    hint: card.hint,
    expiresAt,
    revision: scope.revision,
    existing: !!record,
    reviewUntil: Math.min(scope.expiresAt, sun?.expiresAt ?? Infinity, expiresAt),
  };
  return { device, digest, scope, row, card, sun, record, notice, input, manager, kiosk, stop };
}

export type PreparedCard = Awaited<ReturnType<typeof prepare>>;

function aad(actor: ScanActor, prepared: PreparedCard, id: string) {
  const { row, card } = prepared;
  return credentialAad(
    id,
    actor.orgId,
    JSON.stringify([
      'test-card-v1',
      row.passId,
      row.requestId,
      row.relationshipId,
      row.relationshipGeneration,
      card.bindingId,
      card.assignmentId,
      card.generation,
      card.credentialId,
      row.policyEpoch,
      row.checkRevision,
      row.requestRevision,
    ]),
  );
}

function complete(notice: CardOnlyNotice, values: CardValues) {
  if (
    Object.keys(values).length !== notice.outputs.length ||
    notice.outputs.some((output) => !values[output])
  )
    throw changed();
}

export async function previewCardOnly(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyInput,
  kiosk?: KioskDeskOpen,
) {
  if (!profileEnabledForScanner(ctx, 'prompts', actor)) throw changed();
  return (await prepare(ctx, actor, input, kiosk)).notice;
}

export async function saveCardOnly(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlySave,
  kiosk?: KioskDeskOpen,
) {
  if (!profileEnabledForScanner(ctx, 'prompts', actor)) throw changed();
  const prepared = await prepare(ctx, actor, input, kiosk);
  if (prepared.record || prepared.notice.presentation !== input.presentation || !input.volunteered)
    throw changed();
  complete(prepared.notice, input.values);
  const id = ctx.ids.id();
  const text = JSON.stringify(input.values);
  const envelope = await encryptSecret(await loadKekRing(ctx.env), text, aad(actor, prepared, id));
  const payloadDigest = await keyedDigest(
    ctx.env,
    'profile-card-details-v1',
    JSON.stringify([id, text]),
  );
  const { receiptId } = await commitCardReview(ctx, actor, prepared, {
    id,
    envelope,
    payloadDigest,
  });
  return { step: 'continue' as const, continuation: receiptId };
}

export async function viewCardOnly(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyView,
  kiosk?: KioskDeskOpen,
) {
  const prepared = await prepare(ctx, actor, input, kiosk);
  const { record, notice } = prepared;
  if (!record || input.presentation !== notice.presentation) throw changed();
  const values = CardValuesSchema.parse(
    JSON.parse(
      await decryptSecretText(
        await loadKekRing(ctx.env),
        {
          kekVersion: record.kekVersion,
          iv: new Uint8Array(record.iv),
          wrappedDek: new Uint8Array(record.wrappedDek),
          ciphertext: new Uint8Array(record.ciphertext),
        },
        aad(actor, prepared, record.id),
      ),
    ),
  );
  complete(notice, values);
  const { receiptId, expiresAt } = await commitCardReview(ctx, actor, prepared);
  if (expiresAt <= ctx.clock.now() || !profileEnabledForScanner(ctx, 'views', actor))
    throw changed();
  return { step: 'display' as const, receiptId, expiresAt, values };
}
