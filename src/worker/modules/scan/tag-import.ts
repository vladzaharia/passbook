import type { z } from 'zod';
import type {
  ScanBatchItemSchema,
  TagEvidence,
  TagImportReceipt,
} from '../../../shared/contracts/scan-batch-item.ts';
import type { ScanBatchRequestSchema } from '../../../shared/contracts/scan-session.ts';
import { tagEntryHash } from '../../../shared/credential-tag-seal.ts';
import { CLIENT_TS_MAX_AGE_MS, offlineModeOf } from '../../../shared/scan-offline.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import {
  ALG_P256,
  bytesToHex,
  entryActiveAt,
  recordFromBase64Url,
} from '../../../shared/tag-record.ts';
import { canonicalRecordUid, TAG_TECH, verifyTagRecord } from '../../../shared/tag-record-sign.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { fromBase64Url, sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { approvedPolicy } from '../nfc/record-catalog.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { refHash, refOfLink } from '../nfc/tag-write-ref.ts';
import { isNotFound } from '../passes/builder.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import {
  permitsBasicRecord,
  permitsIssuedRecords,
  recordAdmission,
  recordSessionAcceptsAt,
} from './credential-permissions.ts';
import { permitCovers } from './credential-permit.ts';
import { offlineVerdict } from './offline-policy.ts';
import { bare, unknownOutcome } from './outcome.ts';
import { issued } from './repo-credential-issue.ts';
import * as repo from './repo-tag-import.ts';
import { recordGateScopes, rosterSig, scopeKeyOf } from './roster.ts';
import { credentialEpochOfActor } from './scan-epochs.ts';
import { readTagCapture } from './tag-import-seal.ts';

type Item = z.infer<typeof ScanBatchItemSchema>;
type Roster = z.infer<typeof ScanBatchRequestSchema>['roster'];

function matches(actor: ScanActor, item: Item, evidence: TagEvidence) {
  return (
    evidence.scope.orgId === actor.orgId &&
    evidence.scope.mode === actor.mode &&
    evidence.scannerId === actor.actor.id &&
    evidence.generation === credentialEpochOfActor(actor) &&
    evidence.sessionId === scopeSessionId(actor) &&
    evidence.clientTs === item.clientTs &&
    evidence.idempotencyKey === item.idempotencyKey &&
    evidence.decision === item.door &&
    evidence.entryHash === item.tag?.entryHash &&
    item.code === `t:${evidence.recordId ?? '-'}`
  );
}

async function verified(
  ctx: ServiceContext,
  actor: ScanActor,
  evidence: TagEvidence,
  roster: Roster,
) {
  const { scope, read, clientTs, recordId, entryHash } = evidence;
  const now = ctx.clock.now();
  if (
    scope.profile !== 'basic' ||
    scope.audience !== (scopeSessionId(actor) ?? actor.actor.id) ||
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    evidence.decidedLevel !== 'basic' ||
    evidence.decision !== (evidence.rosterless ? 'unverified' : 'listed') ||
    !recordId ||
    !entryHash ||
    read.record?.state !== 'present' ||
    read.tech !== 'a' ||
    read.type !== 'type2' ||
    read.ndef?.type !== 'U' ||
    read.record.location !== 'type2' ||
    !read.uid ||
    read.source === 'keyboard' ||
    read.incomplete ||
    read.uidRandom ||
    !roster ||
    clientTs > now ||
    now - clientTs > CLIENT_TS_MAX_AGE_MS ||
    roster.asOf > clientTs ||
    roster.validUntil <= clientTs ||
    offlineModeOf(actor.settings) !== 'list' ||
    actor.invalidScannerScope ||
    !permitsBasicRecord(actor, evidence.rosterless === true) ||
    !actor.scanner ||
    !isStaffDeviceRole(actor.scanner.deviceRole)
  )
    return false;
  if (
    !(await permitCovers(ctx, actor, scopeKeyOf(actor), roster.asOf, evidence)) ||
    !(await recordSessionAcceptsAt(ctx, actor, clientTs))
  )
    return false;
  const verdict = await offlineVerdict(ctx, actor);
  if (
    (await rosterSig(ctx, actor, roster.asOf, roster.validUntil)) !== roster.sig ||
    !verdict.ok ||
    !('daily' in verdict)
  )
    return false;
  const { head, snapshot } = await approvedPolicy(ctx, scope);
  if (
    head.digest !== evidence.policyDigest ||
    snapshot.issuedAt > clientTs ||
    snapshot.denials.some((d) => d.subjectDigest === recordId)
  )
    return false;
  const issue = await issued(
    ctx.env.DB,
    actor,
    recordId,
    head.digest,
    now,
    clientTs,
    recordGateScopes(actor, clientTs),
  );
  if (
    !issue ||
    Boolean(issue.exposure) !== Boolean(evidence.rosterless) ||
    !actor.templateIds.includes(issue.template_id) ||
    !verdict.daily.has(issue.template_id)
  )
    return false;
  const match = recordAdmission(actor, clientTs)(issue);
  if (
    !match ||
    !(await permitsIssuedRecords(ctx, { ...actor, event: match.event }, head.id, now, recordId))
  )
    return false;
  const link = refOfLink(read.ndef.value);
  if (!link || (await refHash(ctx.env, actor.orgId, actor.mode, link)) !== issue.ref_hash)
    return false;
  const uid = canonicalRecordUid(read.uid);
  if ((await tagRef(ctx.env, actor.orgId, actor.mode, uid)).ref !== issue.tag_ref) return false;
  const bytes = recordFromBase64Url(read.record.bytes);
  if (bytesToHex(bytes) !== issue.body + issue.signature) return false;
  const checked = await verifyTagRecord({
    orgId: actor.orgId,
    mode: actor.mode,
    tech: TAG_TECH.type2,
    uid,
    bytes,
    nowMs: clientTs,
    keys: (kid) => {
      const key = snapshot.keys.find(
        (k) =>
          k.kid === kid && k.purpose === 'record' && k.validFrom <= clientTs && k.validUntil > now,
      );
      return key ? { alg: ALG_P256, key: fromBase64Url(key.publicKey) } : null;
    },
    recognizes: (catalog, product) =>
      snapshot.catalogs.some(
        (c) =>
          c.catalog.version === catalog &&
          c.catalog.products.some(
            (p) =>
              p.product === product &&
              p.resource === issue.template_id &&
              p.action === 'check-in' &&
              (evidence.rosterless ? !p.rosterRequired && !!p.exposureCap : p.rosterRequired) &&
              p.minimumProof === 'record' &&
              p.risk === 'repeatable' &&
              p.purpose === 'admission' &&
              p.validFrom <= clientTs &&
              p.validUntil > now,
          ),
      ),
  });
  if (!checked.ok || checked.id !== recordId) return false;
  if (
    evidence.rosterless &&
    (checked.record.entries.length !== 1 ||
      snapshot.catalogs.some((c) =>
        c.catalog.products.some((p) => p.rosterRequired || !p.exposureCap),
      ))
  )
    return false;
  for (const unit of checked.record.entries) {
    if (
      entryActiveAt(checked.record.issued, unit, clientTs) &&
      entryActiveAt(checked.record.issued, unit, now) &&
      (await tagEntryHash(recordId, unit.catalog, unit.product, unit.unit)) === entryHash
    )
      return true;
  }
  return false;
}

async function disposition(
  ctx: ServiceContext,
  actor: ScanActor,
  evidence: TagEvidence | null,
  roster: Roster,
) {
  if (!evidence) return 'rejected';
  try {
    return (await verified(ctx, actor, evidence, roster)) ? 'verified' : 'rejected';
  } catch (error) {
    if (error instanceof ConflictError || error instanceof ForbiddenError || isNotFound(error))
      return 'rejected';
    throw error;
  }
}

const receipt = (row: repo.Receipt): TagImportReceipt => ({
  disposition: row.disputed ? 'disputed' : row.disposition,
  decidedLevel: row.decided_level,
  sunCheck: row.sun_check,
  sequence: row.sequence,
});

export async function importTag(ctx: ServiceContext, actor: ScanActor, item: Item, roster: Roster) {
  if (!actor.scanner || !item.tag || !item.door) throw new ForbiddenError();
  const { idempotencyKey: operation, tag, clientTs } = item;
  const requestDigest = await sha256Hex(
    JSON.stringify([
      actor.orgId,
      actor.mode,
      actor.actor.id,
      operation,
      clientTs,
      item.method,
      item.code,
      item.door,
      item.staffId,
      item.direction,
      tag.entryHash,
      tag.sealed,
      roster?.asOf,
      roster?.validUntil,
      roster?.sig,
    ]),
  );
  const prior = await repo.existing(ctx.env.DB, actor, operation, null);
  if (prior && prior.request_digest !== requestDigest) {
    await repo.dispute(ctx, actor, prior);
    return { ...receipt(prior), disposition: 'disputed' as const };
  }
  if (prior && prior.disposition !== 'gap') return receipt(prior);
  const opened = await readTagCapture(ctx, actor, operation, clientTs, tag.sealed);
  const evidence = opened && matches(actor, item, opened.evidence) ? opened.evidence : null;
  // A gap already authenticated its position. Losing the key cannot erase that position
  // or let a retry settle under a replacement pairing.
  const sequence = prior?.sequence ?? evidence?.sequence ?? null;
  const seen = prior ?? (await repo.existing(ctx.env.DB, actor, operation, sequence));
  if (
    seen &&
    (seen.request_digest !== requestDigest || seen.generation !== credentialEpochOfActor(actor))
  ) {
    await repo.dispute(ctx, actor, seen);
    return { ...receipt(seen), disposition: 'disputed' as const };
  }
  if (seen?.disputed || (seen && seen.disposition !== 'gap')) return receipt(seen);
  const stream = await repo.stream(ctx.env.DB, actor);
  if (stream?.disputed)
    return { disposition: 'disputed' as const, decidedLevel: null, sequence, sunCheck: null };
  const gap = sequence !== null && sequence !== (stream?.next ?? 1);
  const valid = opened && opened.validUntil > ctx.clock.now() ? evidence : null;
  const sealKid = evidence ? (opened?.kid ?? null) : null;
  const result: TagImportReceipt = {
    disposition: gap ? 'gap' : await disposition(ctx, actor, valid, roster),
    decidedLevel: evidence?.decidedLevel ?? null,
    sunCheck: evidence?.scope.profile === 'sun' ? 'missing' : null,
    sequence,
  };
  if (seen) {
    if (result.disposition === 'verified' || result.disposition === 'rejected')
      await repo.settle(ctx, actor, seen, result.disposition, sealKid);
    return receipt({ ...seen, disposition: result.disposition });
  }
  try {
    await repo.persist(ctx, actor, {
      operation,
      sealKid,
      requestDigest,
      sealed: tag.sealed,
      clientTs,
      decision: item.door,
      receipt: result,
      evidenceDigest: evidence ? await sha256Hex(JSON.stringify(evidence)) : null,
    });
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    const raced = await repo.existing(ctx.env.DB, actor, operation, sequence);
    if (!raced)
      throw new ConflictError('This operation is already recorded.', 'SCAN_CONFIG_CHANGED');
    if (raced.request_digest !== requestDigest) {
      await repo.dispute(ctx, actor, raced);
      return { ...receipt(raced), disposition: 'disputed' as const };
    }
    return receipt(raced);
  }
  return result;
}

export async function importTagResult(
  ctx: ServiceContext,
  actor: ScanActor,
  item: Item,
  roster: Roster,
) {
  const tag = await importTag(ctx, actor, item, roster);
  return {
    idempotencyKey: item.idempotencyKey,
    outcome: bare(unknownOutcome().outcome),
    tag,
    conflict: item.door !== 'refused' && tag.disposition !== 'verified',
    ...(tag.decidedLevel === null ? { unreadable: true } : {}),
  };
}
