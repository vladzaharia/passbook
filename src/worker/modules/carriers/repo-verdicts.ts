import type { PresentationReceipt } from '../../../shared/contracts/scan-credentials.ts';
import type { Grant } from '../../platform/authority.ts';
import { exists, type GrantCond, tenantCheck } from '../../platform/authority-cond.ts';
import { classifyD1Error, first } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest, requireProfileScanner } from '../scan/profile-scanner.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';

const changed = () => new ConflictError('The presentation changed.', 'PRESENTATION_CHANGED');

export interface Verdict {
  id: string;
  orgId: string;
  mode: 'test';
  scannerId: string;
  sessionId: string;
  readerGeneration: number;
  writerGeneration: number;
  actorDigest: string;
  relationshipId: string;
  subjectId: string;
  policyEpoch: number;
  operationKey: string;
  actionId: string;
  intentDigest: string;
  evidenceDigest: string;
  passId: string;
  handleId: string;
  targetId: string;
  counter: number;
  createdAt: number;
  expiresAt: number;
  state: 'reserved' | 'used' | 'cancelled';
  referenceDigest?: string;
}

const targetScope = `FROM shared_sun_active_handles h WHERE h.org_id=? AND h.mode=?`;

interface Target {
  targetId: string;
  targetDigest: string;
  keysetId: string;
  keyVersion: number;
  handleId: string;
  passId: string;
  relationshipId: string;
  subjectId: string;
  policyEpoch: number;
}

export function targetOf(ctx: ServiceContext, actor: ScanActor, issuer: string, slug: string) {
  return first<Target>(
    ctx.env.DB,
    `SELECT target_id AS targetId,target_digest AS targetDigest,
    keyset_id AS keysetId,key_version AS keyVersion,handle_id AS handleId,pass_id AS passId,
    relationship_id AS relationshipId,subject_id AS subjectId,policy_epoch AS policyEpoch
    ${targetScope} AND issuer_org_id=? AND slug=?`,
    [actor.orgId, actor.mode, issuer, slug],
  );
}

export function verdictOf(
  ctx: ServiceContext,
  actor: ScanActor,
  operation: string,
  byReference = false,
) {
  const device = requireProfileScanner(actor);
  return first<Verdict>(
    ctx.env.DB,
    `SELECT verdict.id,verdict.org_id AS orgId,verdict.mode,scanner_id AS scannerId,session_id AS sessionId,
    reader_generation AS readerGeneration,writer_generation AS writerGeneration,actor_digest AS actorDigest,
    operation_key AS operationKey,action_id AS actionId,intent_digest AS intentDigest,evidence_digest AS evidenceDigest,
    verdict.pass_id AS passId,handle_id AS handleId,target_id AS targetId,counter,verdict.created_at AS createdAt,expires_at AS expiresAt,verdict.state,reference_digest AS referenceDigest,
    handle.relationship_id AS relationshipId,handle.subject_id AS subjectId,verdict.policy_epoch AS policyEpoch
    FROM shared_sun_verdicts verdict JOIN shared_sun_handles handle ON handle.id=verdict.handle_id
    WHERE verdict.org_id=? AND verdict.mode=? AND scanner_id=? AND session_id=? AND ${byReference ? 'reference_digest' : 'operation_key'}=?`,
    [actor.orgId, actor.mode, device.scannerId, device.sessionId, operation],
  );
}

function targetCheck(row: Verdict, fresh: boolean) {
  const sql = targetScope.replace('h.org_id=? AND h.mode=?', 'h.org_id={org} AND h.mode={mode}');
  return tenantCheck(
    'lineage',
    `EXISTS(SELECT 1 ${sql}
    AND h.target_id=? AND h.handle_id=? AND h.pass_id=? AND h.policy_epoch=? AND h.ctr${fresh ? '<' : '='}?)`,
    [row.targetId, row.handleId, row.passId, row.policyEpoch, row.counter],
  );
}

export async function registerVerdict(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Verdict,
  signer: CryptoKey,
) {
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.shared_presentation',
    now: row.createdAt,
    target: row.passId,
    checks: [targetCheck(row, true)],
    tables: ['shared_sun_verdicts'],
  });
  g.insertSelect(
    'shared_sun_verdicts',
    [
      'id',
      'pass_id',
      'handle_id',
      'target_id',
      'policy_epoch',
      'scanner_id',
      'session_id',
      'reader_generation',
      'writer_generation',
      'actor_digest',
      'operation_key',
      'action_id',
      'intent_digest',
      'evidence_digest',
      'reference_digest',
      'counter',
      'created_at',
      'expires_at',
      'state',
    ],
    [
      row.id,
      row.passId,
      row.handleId,
      row.targetId,
      row.policyEpoch,
      row.scannerId,
      row.sessionId,
      row.readerGeneration,
      row.writerGeneration,
      row.actorDigest,
      row.operationKey,
      row.actionId,
      row.intentDigest,
      row.evidenceDigest,
      await sha256Hex((await issuedVerdict(ctx, row, signer)).presentation),
      row.counter,
      row.createdAt,
      row.expiresAt,
      row.state,
    ],
  );
  g.assert('lineage', [exists('shared_sun_verdicts', { id: row.id, state: 'reserved' })]);
  try {
    await g.commit();
    return row;
  } catch (error) {
    const existing = await verdictOf(ctx, actor, row.operationKey);
    if (
      existing &&
      existing.actorDigest === row.actorDigest &&
      existing.intentDigest === row.intentDigest &&
      existing.evidenceDigest === row.evidenceDigest
    )
      return existing;
    const info = classifyD1Error(error, { triggers: true });
    if (info?.kind === 'unique' || info?.kind === 'trigger') throw changed();
    throw error;
  }
}

export async function issuedVerdict(
  ctx: ServiceContext,
  row: Verdict,
  signer: CryptoKey,
): Promise<PresentationReceipt> {
  if (row.referenceDigest) {
    const current = await first<{ id: string }>(
      ctx.env.DB,
      `SELECT h.handle_id AS id ${targetScope}
      AND h.target_id=? AND h.handle_id=? AND h.pass_id=? AND h.policy_epoch=?`,
      [row.orgId, row.mode, row.targetId, row.handleId, row.passId, row.policyEpoch],
    );
    if (!current) throw changed();
  }
  const token = new TextEncoder().encode(
    JSON.stringify([
      'passbook.sun.verdict',
      1,
      row.id,
      row.orgId,
      row.mode,
      row.passId,
      row.handleId,
      row.policyEpoch,
      row.scannerId,
      row.readerGeneration,
      row.sessionId,
      row.writerGeneration,
      row.actorDigest,
      row.operationKey,
      row.actionId,
      row.intentDigest,
      row.evidenceDigest,
      row.createdAt,
      row.expiresAt,
    ]),
  );
  const proof = toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', signer, token)));
  if (row.referenceDigest && row.referenceDigest !== (await sha256Hex(proof))) throw changed();
  const state =
    row.state === 'reserved' && row.expiresAt <= ctx.clock.now() ? 'expired' : row.state;
  return { presentation: proof, state, expiresAt: row.expiresAt };
}

export function sharedVerdictChecks(row: Verdict, now: number) {
  return [
    targetCheck(row, false),
    tenantCheck(
      'lineage',
      `EXISTS(SELECT 1 FROM shared_sun_verdicts v
    WHERE v.org_id={org} AND v.mode={mode} AND v.id=? AND v.operation_key=? AND v.actor_digest=?
      AND v.pass_id=? AND v.action_id=? AND v.state='reserved' AND v.expires_at>?)`,
      [row.id, row.operationKey, row.actorDigest, row.passId, row.actionId, now],
    ),
  ];
}
export function consumeVerdict(g: Grant, row: Verdict, now: number, won: GrantCond[]) {
  g.update('shared_sun_verdicts', {
    where: { id: row.id, state: 'reserved' },
    set: { state: 'used', consumed_at: now },
    when: won,
  });
  g.assert(
    'lineage',
    [exists('shared_sun_verdicts', { id: row.id, state: 'used', consumed_at: now })],
    { when: won },
  );
}

export async function sharedByReference(ctx: ServiceContext, actor: ScanActor, digest: string) {
  const row = await verdictOf(ctx, actor, digest, true);
  if (!row) return null;
  if (
    row.actorDigest !== (await profileActorDigest(actor)) ||
    actor.mode !== 'test' ||
    actor.events
  )
    throw changed();
  return row;
}
