import { grantedBatch } from '../../platform/authority-batch.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { KioskPresentationProof } from '../kiosk/profile-presentations.ts';
import { kioskCardGuard } from '../kiosk/repo-profile-desk-card.ts';
import type { ScanActor } from '../scan/actor.ts';
import { consumePresentation, presentationChecks } from '../scan/presentation-proof.ts';
import { scanAuditActor, scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { PreparedCard } from './card-only.ts';
import { spendManagerApproval } from './repo-desk-manager.ts';
import { cardCaseCheck, currentCard, currentCardReview } from './repo-exceptions.ts';
import { stopCaseCheck } from './repo-profile-stop.ts';

const fresh = `SELECT 1 FROM scan_presentations tap JOIN profile_desk_cases desk
  ON desk.org_id=tap.org_id AND desk.mode=tap.mode AND desk.pass_id=tap.pass_id
  WHERE tap.org_id=? AND tap.mode=? AND desk.id=? AND tap.id=? AND tap.created_at>=desk.created_at`;
export function freshCardRead(
  db: D1Database,
  actor: ScanActor,
  caseId: string,
  presentation: string,
) {
  return first(db, fresh, [actor.orgId, actor.mode, caseId, presentation]);
}

export async function commitCardReview(
  ctx: ServiceContext,
  actor: ScanActor,
  prepared: PreparedCard,
  save?: { id: string; envelope: Envelope; payloadDigest: string },
) {
  const now = ctx.clock.now();
  const { scope, row, device, card, sun, input, digest, notice, record, manager, kiosk, stop } =
    prepared;
  const recordId = save?.id ?? record?.id;
  const receiptId = ctx.ids.id();
  const expiresAt = Math.min(
    now + 15000,
    scope.expiresAt,
    notice.expiresAt,
    sun?.expiresAt ?? Infinity,
  );
  if (!recordId || expiresAt <= now)
    throw new ConflictError('Start a new card review.', 'CARD_REVIEW_CHANGED');
  const checks = [
    currentCardReview(row),
    currentCard(row, card),
    cardCaseCheck(row, scope.id, input.presentationId, digest, scope.revision, now),
    ...(stop ? [stopCaseCheck(stop, now)] : []),
  ];
  if (sun && !manager && !kiosk)
    checks.push(
      ...presentationChecks(actor, sun, now),
      tenantCheck(
        'lineage',
        `EXISTS(${fresh.replace('tap.org_id=? AND tap.mode=?', 'tap.org_id={org} AND tap.mode={mode}').replace('desk.org_id=tap.org_id AND desk.mode=tap.mode', 'desk.org_id={org} AND desk.mode={mode}')})`,
        [scope.id, sun.id],
      ),
    );
  if (record)
    checks.push(
      tenantCheck(
        'lineage',
        `EXISTS(SELECT 1 FROM profile_card_details d
    WHERE d.org_id={org} AND d.mode={mode} AND d.pass_id=? AND d.id=? AND d.request_id=? AND d.binding_id=?
    AND d.assignment_id=? AND d.ended_at IS NULL AND d.expires_at>?)`,
        [row.passId, record.id, row.requestId, card.bindingId, card.assignmentId, now],
      ),
    );
  const g = scanWriteGrant(ctx, actor, {
    purpose: save ? 'org_mode.scan.card_save' : 'org_mode.scan.card_view',
    now,
    target: row.passId,
    tables: [
      'profile_desk_cases',
      'profile_desk_presentations',
      'profile_card_views',
      ...(save ? ['profile_card_details'] : []),
      ...(manager
        ? ['profile_override_approvals', 'scan_overrides']
        : sun
          ? ['scan_presentations']
          : []),
      ...(kiosk ? ['kiosk_profile_card_views'] : []),
    ],
    checks,
  });
  const guard = manager
    ? spendManagerApproval(ctx, actor, g, now, {
        manager,
        caseId: scope.id,
        passId: row.passId,
        presentationId: input.presentationId,
        action: 'card',
        purpose: save ? 'org_mode.scan.card_save' : 'org_mode.scan.card_view',
      })
    : null;
  if (save) {
    const { envelope } = save;
    g.insertSelect(
      'profile_card_details',
      [
        'id',
        'pass_id',
        'request_id',
        'relationship_id',
        'relationship_generation',
        'assignment_id',
        'assignment_generation',
        'binding_id',
        'credential_id',
        'owner_generation',
        'credential_generation',
        'lifecycle_generation',
        'policy_epoch',
        'check_revision',
        'request_revision',
        'scanner_id',
        'staff_id',
        'case_id',
        'idempotency_key',
        'payload_digest',
        'created_at',
        'expires_at',
        'kek_version',
        'iv',
        'wrapped_dek',
        'ciphertext',
      ],
      [
        save.id,
        row.passId,
        row.requestId,
        row.relationshipId,
        row.relationshipGeneration,
        card.assignmentId,
        card.generation,
        card.bindingId,
        card.credentialId,
        row.ownerGeneration,
        row.credentialGeneration,
        row.lifecycleGeneration,
        row.policyEpoch,
        row.checkRevision ?? 0,
        row.requestRevision,
        device.scannerId,
        device.staffId,
        scope.id,
        input.idempotencyKey,
        save.payloadDigest,
        now,
        notice.expiresAt,
        envelope.kekVersion,
        envelope.iv,
        envelope.wrappedDek,
        envelope.ciphertext,
      ],
    );
  }
  g.insertSelect(
    'profile_card_views',
    [
      'id',
      'pass_id',
      'case_id',
      'record_id',
      'actor_digest',
      'scanner_id',
      'session_id',
      'staff_id',
      'operation_key',
      'action_id',
      'presentation_digest',
      'created_at',
      'expires_at',
      'outcome',
      'outcome_key',
    ],
    [
      receiptId,
      row.passId,
      scope.id,
      recordId,
      digest,
      device.scannerId,
      device.sessionId,
      device.staffId,
      scope.admissionOperationKey,
      scope.actionId,
      notice.presentation,
      now,
      expiresAt,
      save ? 'matched' : null,
      save ? input.idempotencyKey : null,
    ],
  );
  g.update('profile_desk_presentations', {
    where: { id: input.presentationId, pass_id: row.passId, case_id: scope.id, consumed_at: null },
    set: { consumed_at: now },
    require: 'one',
  });
  g.update('profile_desk_cases', {
    where: { id: scope.id, pass_id: row.passId, state: 'open', revision: scope.revision },
    set: { state: 'resolved' },
    inc: ['revision'],
    require: 'one',
  });
  if (sun && !manager) consumePresentation(g, sun, now);
  if (kiosk)
    g.insertSelect(
      'kiosk_profile_card_views',
      ['pass_id', 'view_id', 'presentation_id', 'basic_binding_id'],
      [row.passId, receiptId, sun?.id ?? null, kiosk.basic?.bindingId ?? null],
    );
  g.add(
    grantedAudit(g, ctx, {
      orgId: actor.orgId,
      ...scanAuditActor(actor),
      action: save ? 'scan.profile_desk.card_save' : 'scan.profile_desk.card_view',
      targetType: 'profile_desk_case',
      targetId: scope.id,
      detail: {
        staffId: device.staffId,
        ...(manager ? { managerStaffId: manager.managerId } : {}),
      },
    }),
  );
  const kioskGuard = kiosk
    ? kioskCardGuard(ctx, actor, kiosk, sun as KioskPresentationProof | null, scope.id, !!save, now)
    : null;
  await grantedBatch(ctx.env.DB, [
    ...(guard ? [guard] : []),
    ...(kioskGuard ? [kioskGuard] : []),
    g,
  ]);
  return { receiptId, expiresAt };
}
