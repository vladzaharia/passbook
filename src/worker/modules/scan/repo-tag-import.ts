import type { TagImportReceipt } from '../../../shared/contracts/scan-batch-item.ts';
import { grant } from '../../platform/authority.ts';
import type { Envelope } from '../../platform/crypto.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type Administrator, recordGrant } from '../credential-offline/repo-record-trust.ts';
import type { EnvelopeRaw } from '../nfc/keyset-seal.ts';
import type { ScanActor } from './actor.ts';
import { scanActorChecks, scanPrincipal } from './authority-checks.ts';
import { credentialEpochOfActor } from './scan-epochs.ts';

export interface SealRow extends EnvelopeRaw {
  id: string;
  public_key: string;
}

export async function installSeal(
  ctx: ServiceContext,
  admin: Administrator,
  id: string,
  kid: number,
  point: string,
  envelope: Envelope,
  validUntil: number,
  purpose: 'seal' | 'roster' = 'seal',
) {
  const g = recordGrant(ctx, admin, 'seal', []);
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
      point,
      purpose,
      envelope.kekVersion,
      envelope.iv,
      envelope.wrappedDek,
      envelope.ciphertext,
      ctx.clock.now(),
      validUntil,
    ],
  );
  await g.commit();
}

export function activeKey(db: D1Database, org: string, kid: number, clientTs: number, now: number) {
  return first<SealRow>(
    db,
    `SELECT * FROM scan_tag_seal_keys WHERE org_id = ? AND mode = 'test'
    AND purpose = 'seal' AND kid = ? AND revoked_at IS NULL AND valid_from <= ? AND valid_until > ?`,
    [org, kid, clientTs, now],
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
    coalesce(max(disputed),0) AS disputed FROM scan_tag_imports
    WHERE org_id = ? AND mode = ? AND scanner_id = ? AND generation = ?`,
    [actor.orgId, actor.mode, actor.actor.id, credentialEpochOfActor(actor)],
  );
}

export interface Import {
  operation: string;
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

export async function persist(ctx: ServiceContext, actor: ScanActor, item: Import) {
  const { receipt: r } = item;
  const g = importGrant(ctx, actor);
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
) {
  const g = importGrant(ctx, actor);
  g.update('scan_tag_imports', {
    where: { id: row.id, scanner_id: actor.actor.id, disposition: 'gap', disputed: 0 },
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

export async function issued(
  db: D1Database,
  actor: ScanActor,
  id: string,
  policyDigest: string,
  now: number,
  clientTs: number,
) {
  return first<{
    binding_id: string;
    tag_ref: string;
    ref_hash: string;
    template_version: string;
    personalization: string;
    exposure: number;
    template_id: string;
    signature: string;
    body: string;
  }>(
    db,
    `SELECT i.binding_id, t.tag_ref, t.ref_hash, p.template_id, p.template_version, p.personalization, i.signature, i.body, EXISTS(SELECT 1 FROM tag_record_exposures x WHERE x.issue_id=i.id) AS exposure FROM tag_record_issues i
    JOIN tag_record_catalogs c ON c.id = i.catalog_id
    JOIN tag_record_activations x ON x.issue_id=i.id AND x.org_id=i.org_id AND x.mode=i.mode
      AND x.job_id=i.job_id AND x.activated_at<=? AND x.ended_at IS NULL
    JOIN credential_bindings b ON b.id = i.binding_id AND b.org_id=i.org_id AND b.mode=i.mode
      AND b.assignment_id=i.assignment_id AND b.credential_id=i.credential_id
      AND b.assignment_generation=i.assignment_generation AND b.owner_generation=i.owner_generation
      AND b.credential_generation=i.credential_generation
    JOIN carrier_assignments a ON a.id = b.assignment_id AND a.generation=i.assignment_generation
      AND a.starts_at<=? AND a.carrier_id=b.carrier_id
    JOIN carriers k ON k.id = b.carrier_id AND k.generation=a.generation AND k.profile='basic'
    JOIN carrier_environments e ON e.id = b.credential_id AND e.carrier_id=k.id AND e.system='uid'
    JOIN nfc_tags t ON t.id = e.tag_id JOIN passes p ON p.id = b.pass_id
    WHERE i.org_id = ? AND i.mode = 'test' AND i.id = ? AND i.state = 'signed'
      AND c.digest = ? AND i.expires_at > ? AND b.state = 'active' AND a.closed_at IS NULL
      AND (a.ends_at IS NULL OR a.ends_at > ?) AND k.custody_state = 'assigned'
      AND e.state = 'commissioned' AND t.status = 'active' AND t.lost_at IS NULL
      AND p.org_id=i.org_id AND p.mode=i.mode AND p.profile_required=0
      AND p.status = 'active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
      AND p.test_data_quarantined = 0 AND p.owner_generation = i.owner_generation
      AND p.credential_generation = i.credential_generation
      AND NOT EXISTS (SELECT 1 FROM tag_record_issues later WHERE later.org_id=i.org_id
        AND later.mode=i.mode AND later.binding_id=i.binding_id AND later.serial>i.serial)
      AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id = p.id AND tr.state = 'pending')`,
    [clientTs, clientTs, actor.orgId, id, policyDigest, now, now],
  );
}
