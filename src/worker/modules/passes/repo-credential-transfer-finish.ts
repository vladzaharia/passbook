import { type Check, passRow, releaseHead, rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { issueToken, sealPart } from '../../platform/capability-token.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { grantTransferFinish } from '../delivery/repo-issuance.ts';
import type { GuestRotation } from '../quad-codes/guest-rotate.ts';
import { type PassQuadPlan, rotateQuadRow } from '../quad-codes/repo.ts';
import { rotateGuestRow } from '../quad-codes/repo-guest.ts';
import { CONFLICT_CODES, transferGrant } from './credential-transfer-grant.ts';
import { transferAssetRetirement } from './repo-credential-transfer-assets.ts';
import {
  eligibleOwner,
  identityRevision,
  noTargetTombstone,
  releaseIssued,
} from './repo-credential-transfer-fences.ts';
import { payloadPart } from './repo-credential-transfer-payload.ts';
import type {
  ConnectionTransferContent,
  CredentialTransferAuthority,
  CredentialTransferTarget,
  TransferPass,
  TransferRow,
} from './repo-credential-transfer-read.ts';
import type { PassReleaseSnapshot } from './repo-release.ts';
import { rotateRollingSeed } from './repo-rolling.ts';
import { upsertScanCodeSeal } from './repo-scan-code-seal.ts';
import { rollingRotationPlan } from './rolling-plan.ts';
import type { ScanCodeSeal } from './scan-code-seal.ts';

export interface FinishTransferInput {
  transfer: TransferRow;
  source: TransferPass;
  release: PassReleaseSnapshot;
  releaseVersion: string;
  ownRelease: boolean;
  serial: string;
  /** The new device token as built into pass.json; the row takes its MAC and a sealed copy. */
  authToken: string;
  /** The column value for the new code (its digest), and its sealed copy. */
  scanCodeDigest: string;
  scanCodeSeal: ScanCodeSeal;
  quad: PassQuadPlan;
  guest: GuestRotation | null;
  barcodeHash: string | null;
  lookupHash: string | null;
  targetRefs: string[];
  objectKey: string;
  objectSha256: string;
  objectSize: number;
  contentHash: string;
  credentialKeysetCommitment: string;
  content: ConnectionTransferContent;
  /** A joined card's generated lookup value was replaced with the credentials. */
  lookupReplaced: boolean;
  passJson: string;
  title: string | null;
  subtitle: string | null;
  now: number;
  /** Who started it, when the start's request is also finishing it; otherwise a job finishes. */
  authority?: CredentialTransferAuthority | undefined;
}

function finishChecks(i: FinishTransferInput, target: CredentialTransferTarget): Check[] {
  const { transfer: t, source: s } = i;
  const p = s.pass;
  const connection: Check[] =
    t.source_connection_id === null
      ? []
      : [
          rowIs(
            'passes',
            p.id,
            {
              connection_id: t.source_connection_id,
              external_ref: t.source_connection_ref,
              status: 'active',
              removed_at: null,
              deleted_at: null,
            },
            'lineage',
          ),
          tenantCheck(
            'lineage',
            `EXISTS (SELECT 1 FROM pass_credential_transfer_payloads payload
              JOIN pass_credential_transfers x ON x.id = payload.transfer_id
              WHERE payload.transfer_id = ? AND x.org_id = {org})`,
            [t.id],
          ),
        ];
  return [
    rowIs(
      'pass_credential_transfers',
      t.id,
      {
        pass_id: p.id,
        state: 'pending',
        target_generation: t.target_generation,
        source_lifecycle_generation: t.source_lifecycle_generation,
        source_link_generation: t.source_link_generation,
        target_holder_email: t.target_holder_email,
        target_owner_user_id: t.target_owner_user_id,
      },
      'lineage',
    ),
    ...passRow(p.id, p.rowVersion),
    rowIs(
      'passes',
      p.id,
      {
        credential_generation: t.target_generation,
        owner_generation: p.ownerGeneration,
        lifecycle_generation: t.source_lifecycle_generation,
        link_generation: t.source_link_generation,
        holder_email: p.holderEmail,
        owner_user_id: p.ownerUserId,
        removed_at: p.removedAt,
        deleted_at: null,
        test_data_quarantined: 0,
      },
      'lineage',
    ),
    identityRevision(p.id, s.identityRevision),
    ...(i.ownRelease
      ? [releaseIssued(i.release.id)]
      : [releaseHead(p.templateId, p.mode, 'apple', i.release.id)]),
    eligibleOwner(p.id, target),
    noTargetTombstone(i.targetRefs),
    ...connection,
  ];
}

/**
 * FINISH, as one grant placed after the completing update. A moved row (`stale`, `lineage`) or a release
 * approved since the rebuild leaves the transfer pending and answers false; the sweep rebuilds.
 */
export async function finishTransferBatch(
  ctx: ServiceContext,
  i: FinishTransferInput,
): Promise<boolean> {
  const { transfer: t, source: s, now } = i;
  const p = s.pass;
  const target: CredentialTransferTarget = {
    holderEmail: t.target_holder_email,
    ownerUserId: t.target_owner_user_id,
  };
  const cause =
    t.requested_by_type === 'api_key'
      ? 'api'
      : t.requested_by_type === 'connection'
        ? 'connection'
        : 'admin';
  const connection = t.source_connection_id !== null;
  if (connection && p.mode !== 'live') return false;
  const g = await transferGrant(ctx, i.authority, 'finish', p, finishChecks(i, target));
  if (!g) return false;
  const auth = await issueToken(ctx.env, 'apple-auth', p.id, p.orgId, i.authToken);
  // The new credential gets a new seed with its new scan code, if the pass rolls.
  const rolling = await rollingRotationPlan(ctx, p.orgId, p.id, p.mode);
  if (rolling) rotateRollingSeed(g, rolling, { expectedVersion: p.version, now });
  g.update('passes', {
    set: {
      serial: i.serial,
      auth_token: auth.mac,
      scan_code: i.scanCodeDigest,
      barcode_hash: i.barcodeHash,
      lookup_hash: i.lookupHash,
      holder_email: target.holderEmail,
      owner_user_id: target.ownerUserId,
      template_version: i.releaseVersion,
      release_id: i.release.id,
      personalization: JSON.stringify(i.content.personalization),
      field_sources: JSON.stringify(i.content.fieldSources),
      display_title: i.title,
      display_subtitle: i.subtitle,
      object_key: i.objectKey,
      object_sha256: i.objectSha256,
      object_size: i.objectSize,
      content_hash: i.contentHash,
      modified_at: now,
      modified_collision: Math.floor(now / 1000) === Math.floor(p.modifiedAt / 1000) ? 1 : 0,
      removal_published_generation: p.removedAt === null ? null : s.lifecycleGeneration,
      pending_cause: cause,
      pending_actor_type: t.requested_by_type,
      pending_actor_id: t.requested_by_id,
      pending_pass_json: i.passJson,
      pending_source: null,
      ...(connection ? { sync_error_code: null } : {}),
    },
    inc: ['version'],
    where: { id: p.id },
    require: 'one',
    returning: ['id'],
  });
  // After the pass update: the first statement's result decides whether the transfer wrote.
  upsertScanCodeSeal(g, p.id, i.scanCodeDigest, p.version + 1, i.scanCodeSeal);
  rotateQuadRow(g, i.quad, i.scanCodeDigest, p.version + 1, now);
  if (i.guest)
    rotateGuestRow(g, p.id, i.guest.plan, i.scanCodeDigest, p.version + 1, now, i.guest.from);
  g.include(...sealPart('apple-auth', p.id, auth.mac, auth.seal, { holder: g.pinned }));
  g.update('pass_credential_transfers', {
    set: { state: 'completed', completed_at: now },
    where: { id: t.id, pass_id: p.id, state: 'pending' },
    require: 'one',
    returning: ['id'],
  });
  transferAssetRetirement(g, {
    transferId: t.id,
    passId: p.id,
    sourceGeneration: s.credentialGeneration,
    now,
  });
  g.add(...grantTransferFinish(g, { passId: p.id, transferId: t.id, objectKey: i.objectKey }));
  if (connection) g.include(payloadPart(g, p.id, 'delete', t.id));
  const event = (kind: string, actorType: string | null, actorId: string | null, data: object) =>
    g.insertSelect(
      'pass_events',
      ['id', 'pass_id', 'kind', 'device', 'actor_type', 'actor_id', 'data', 'at'],
      [ctx.ids.ordered(now), p.id, kind, null, actorType, actorId, JSON.stringify(data), now],
    );
  event('pass.updated', t.requested_by_type, t.requested_by_id, {
    version: p.version + 1,
    cause,
    source: null,
    notified: false,
  });
  event('push.queued', null, null, { version: p.version + 1, devices: 0 });
  if (
    t.requested_by_type === 'connection' &&
    target.ownerUserId !== null &&
    p.holderEmail !== target.holderEmail
  )
    grantedAudit(g, ctx, {
      orgId: p.orgId,
      actorType: 'connection',
      actorId: t.requested_by_id,
      action: 'holder.attach',
      targetType: 'pass',
      targetId: p.id,
      detail: { via: 'email', userId: target.ownerUserId },
    });
  if (i.lookupReplaced)
    grantedAudit(g, ctx, {
      orgId: p.orgId,
      actorType: t.requested_by_type as AuditEntry['actorType'],
      actorId: t.requested_by_id,
      action: 'pass.join_lookup_replaced',
      targetType: 'pass',
      targetId: p.id,
      detail: { transferId: t.id },
    });
  grantedAudit(g, ctx, {
    orgId: p.orgId,
    actorType: 'system',
    actorId: null,
    action: 'pass.transfer_completed',
    targetType: 'pass',
    targetId: p.id,
    detail: { transferId: t.id, generation: t.target_generation },
  });
  try {
    const result = await g.commit();
    return (result[0]?.results?.length ?? 0) === 1;
  } catch (error) {
    if (error instanceof AppError && CONFLICT_CODES.has(error.code)) return false;
    // Provider retirement is held by the completion trigger, which the grant cannot express as a check.
    if (error instanceof Error && error.message.includes('credential transfer is not ready'))
      return false;
    throw error;
  }
}
