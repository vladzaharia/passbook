import type { TagImportReceipt } from '../../../shared/contracts/scan-batch-item.ts';
import { type Grant, grant } from '../../platform/authority.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import { gt, gte, lte } from '../../platform/authority-expr.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type Administrator, recordGrant } from '../credential-offline/repo-record-trust.ts';
import type { EnvelopeRaw } from '../nfc/keyset-seal.ts';
import type { ScanActor } from './actor.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import { credentialEpochOfActor } from './scan-epochs.ts';

export interface SealRow extends EnvelopeRaw {
  id: string;
  public_key: string;
  valid_until: number;
}

export interface SealKey {
  id: string;
  kid: number;
  purpose: 'seal' | 'roster';
  publicKey: string;
  envelope: Envelope;
  validUntil: number;
}

const usable = (purpose: SealKey['purpose'], now: number, until: number) => ({
  purpose,
  revoked_at: null,
  valid_from: lte(now),
  valid_until: gte(until),
});

export function sealSlots(db: D1Database, orgId: string, now: number, until: number) {
  return all<{ kid: number; purpose: SealKey['purpose']; usable: number }>(
    db,
    `SELECT kid,purpose,(revoked_at IS NULL AND valid_from<=? AND valid_until>=?) AS usable
     FROM scan_tag_seal_keys WHERE org_id=? AND mode='test'`,
    [now, until, orgId],
  );
}

function insertSeal(g: Grant, key: SealKey, now: number, until?: number) {
  const { id, kid, publicKey, envelope, purpose, validUntil } = key;
  g.insertSelect(
    'scan_tag_seal_keys',
    [
      'id',
      'kid',
      'public_key',
      'purpose',
      'kek_version',
      'iv',
      'wrapped_dek',
      'ciphertext',
      'valid_from',
      'valid_until',
    ],
    [
      id,
      kid,
      publicKey,
      purpose,
      envelope.kekVersion,
      envelope.iv,
      envelope.wrappedDek,
      envelope.ciphertext,
      now,
      validUntil,
    ],
    until === undefined
      ? undefined
      : { when: [notExists('scan_tag_seal_keys', usable(purpose, now, until))] },
  );
}

export async function installSeal(ctx: ServiceContext, admin: Administrator, key: SealKey) {
  const g = recordGrant(ctx, admin, 'seal', []);
  insertSeal(g, key, ctx.clock.now());
  await g.commit();
}

// The catalog and the pair commit together. A concurrent approval may have filled a slot.
export function rosterSealGrant(
  ctx: ServiceContext,
  admin: Administrator,
  keys: SealKey[],
  until: number,
) {
  const g = recordGrant(ctx, admin, 'seal', []);
  const now = ctx.clock.now();
  for (const key of keys) insertSeal(g, key, now, until);
  g.assert('stale', [
    exists('scan_tag_seal_keys', usable('seal', now, until)),
    exists('scan_tag_seal_keys', usable('roster', now, until)),
  ]);
  return g;
}

export function captureKey(db: D1Database, org: string, kid: number, clientTs: number) {
  return first<SealRow>(
    db,
    `SELECT * FROM scan_tag_seal_keys WHERE org_id = ? AND mode = 'test'
    AND purpose = 'seal' AND kid = ? AND revoked_at IS NULL AND valid_from <= ? AND valid_until > ?`,
    [org, kid, clientTs, clientTs],
  );
}

export interface Receipt {
  id: string;
  operation_id: string;
  request_digest: string;
  disposition: TagImportReceipt['disposition'];
  decided_level: 'basic' | null;
  sun_check: TagImportReceipt['sunCheck'];
  sequence: number | null;
  disputed: number;
  generation: number;
}

export function existing(db: D1Database, actor: ScanActor, key: string, sequence: number | null) {
  return first<Receipt>(
    db,
    `SELECT * FROM scan_tag_imports
    WHERE org_id = ? AND mode = ? AND scanner_id = ?
    AND (operation_id = ? OR (generation = ? AND sequence = ?))
    ORDER BY operation_id = ? DESC LIMIT 1`,
    [actor.orgId, actor.mode, actor.actor.id, key, credentialEpochOfActor(actor), sequence, key],
  );
}

export function stream(db: D1Database, actor: ScanActor) {
  return first<{ next: number; disputed: number }>(
    db,
    `SELECT
    coalesce(max(CASE WHEN disposition <> 'gap' THEN sequence END),0) + 1 AS next,
    coalesce(max(CASE WHEN sequence IS NULL THEN 1 ELSE disputed END),0) AS disputed
    FROM scan_tag_imports
    WHERE org_id = ? AND mode = ? AND scanner_id = ? AND generation = ?`,
    [actor.orgId, actor.mode, actor.actor.id, credentialEpochOfActor(actor)],
  );
}

export interface Import {
  operation: string;
  sealKid: number | null;
  requestDigest: string;
  evidenceDigest: string | null;
  sealed: string;
  decision: string;
  clientTs: number;
  receipt: TagImportReceipt;
}

function importGrant(ctx: ServiceContext, actor: ScanActor) {
  return grant(ctx, {
    principal: scanPrincipal(actor),
    purpose: 'org_mode.scan.tag_import',
    checks: scanActorChecks(actor, { now: ctx.clock.now() }),
    tables: ['scan_tag_imports'],
    codes: { lineage: 'SCAN_CONFIG_CHANGED', stale: 'SCAN_CONFIG_CHANGED' },
  });
}

// Recheck inside the write grant. A concurrent upload may have quarantined the stream.
function requireContinuity(
  g: Grant,
  actor: ScanActor,
  sequence: number | null,
  sealKid: number | null,
  verifiedAt: number | null,
) {
  const stream = { scanner_id: actor.actor.id, generation: credentialEpochOfActor(actor) };
  g.assert('stale', [
    notExists('scan_tag_imports', { ...stream, disputed: 1 }),
    notExists('scan_tag_imports', { ...stream, sequence: null }),
  ]);
  if (sequence !== null && sequence > 1) {
    const previous = { ...stream, sequence: sequence - 1 };
    g.assert('stale', [
      exists('scan_tag_imports', previous),
      notExists('scan_tag_imports', { ...previous, disposition: 'gap' }),
    ]);
  }
  if (sealKid !== null) {
    g.assert('stale', [
      exists('scan_tag_seal_keys', {
        kid: sealKid,
        purpose: 'seal',
        revoked_at: null,
        ...(verifiedAt !== null ? { valid_until: gt(verifiedAt) } : {}),
      }),
    ]);
  }
}

export async function persist(ctx: ServiceContext, actor: ScanActor, item: Import) {
  const { receipt: r } = item;
  const g = importGrant(ctx, actor);
  requireContinuity(
    g,
    actor,
    r.disposition === 'gap' ? null : r.sequence,
    item.sealKid,
    r.disposition === 'verified' ? ctx.clock.now() : null,
  );
  g.insertSelect(
    'scan_tag_imports',
    [
      'id',
      'scanner_id',
      'generation',
      'operation_id',
      'request_digest',
      'evidence_digest',
      'sequence',
      'sealed',
      'disposition',
      'decision',
      'decided_level',
      'sun_check',
      'client_ts',
      'received_at',
    ],
    [
      ctx.ids.id(),
      actor.actor.id,
      credentialEpochOfActor(actor),
      item.operation,
      item.requestDigest,
      item.evidenceDigest,
      r.sequence,
      item.sealed,
      r.disposition,
      item.decision,
      r.decidedLevel,
      r.sunCheck,
      item.clientTs,
      ctx.clock.now(),
    ],
  );
  await g.commit();
}

export async function settle(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Receipt,
  disposition: 'verified' | 'rejected',
  sealKid: number | null,
) {
  const g = importGrant(ctx, actor);
  const verifiedAt = disposition === 'verified' ? ctx.clock.now() : null;
  requireContinuity(g, actor, row.sequence, sealKid, verifiedAt);
  g.update('scan_tag_imports', {
    where: {
      id: row.id,
      scanner_id: actor.actor.id,
      generation: credentialEpochOfActor(actor),
      disposition: 'gap',
      disputed: 0,
    },
    set: { disposition },
    require: 'one',
  });
  await g.commit();
}

export async function dispute(ctx: ServiceContext, actor: ScanActor, row: Receipt) {
  const g = importGrant(ctx, actor);
  g.update('scan_tag_imports', {
    where: { id: row.id, scanner_id: actor.actor.id },
    set: { disputed: 1 },
    require: 'one',
  });
  await g.commit();
}
