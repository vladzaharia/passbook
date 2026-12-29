import {
  type SignedUnit,
  SignedUnitSchema,
  type UnitClose,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { exists, tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { passTemplateUsableCheck } from '../scan/repo-scan-checks.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';

export interface Ticket {
  passId: string;
  templateId: string;
  templateVersion: string;
  scanCodeDigest: string;
  ticketId: string;
  ticketRevision: number;
  ownerGeneration: number;
  credentialGeneration: number;
  lifecycleGeneration: number;
  generation: number;
  eventGeneration: number;
  closesAt: number;
}

export function eligibleTicket(db: D1Database, actor: ScanActor, ticketId: string) {
  return first<Ticket>(
    db,
    `SELECT p.id AS passId,p.template_id AS templateId,p.template_version AS templateVersion,p.scan_code AS scanCodeDigest,
    t.id AS ticketId,t.revision AS ticketRevision,p.owner_generation AS ownerGeneration,
    p.credential_generation AS credentialGeneration,p.lifecycle_generation AS lifecycleGeneration,
    e.config_epoch AS eventGeneration,min(e.closes_at,coalesce(t.expires_at,e.closes_at)) AS closesAt,
    1+coalesce((SELECT max(generation) FROM admission_allocations old WHERE old.ticket_id=t.id),0) AS generation
    FROM ticket_reservations t JOIN passes p ON p.id=t.pass_id AND p.org_id=t.org_id AND p.mode=t.mode
    JOIN template_versions tv ON tv.template_id=p.template_id AND tv.version=p.template_version
    JOIN scan_events e ON e.id=t.scope_id AND e.org_id=t.org_id AND e.mode=t.mode AND e.archived_at IS NULL
    JOIN admission_scopes scope ON scope.id=e.id AND scope.org_id=e.org_id AND scope.mode=e.mode
    WHERE t.org_id=? AND t.mode='test' AND t.id=? AND t.scope_id=? AND t.state='held'
      AND p.scan_code IS NOT NULL AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL
      AND p.test_data_quarantined=0 AND p.profile_required=0 AND e.match_input IS NULL
      AND p.connection_id IS NULL AND json_extract(tv.manifest,'$.scan.access') IS NULL
      AND json_extract(tv.manifest,'$.scan.window') IS NULL AND json_extract(tv.manifest,'$.scan.flags') IS NULL
      AND (json_extract(tv.manifest,'$.scan') IS NULL OR (
        json_array_length(tv.manifest,'$.scan.actions')=1
        AND json_extract(tv.manifest,'$.scan.actions[0].id')='check_in'
        AND json_extract(tv.manifest,'$.scan.actions[0].kind')='check_in'
        AND coalesce(json_extract(tv.manifest,'$.scan.actions[0].confirm'),0)=0))
      AND NOT EXISTS(SELECT 1 FROM pass_check_in rule WHERE rule.pass_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM scan_gates gate WHERE gate.pass_id=p.id AND gate.state IN ('in','used'))
      AND NOT EXISTS(SELECT 1 FROM admission_allocations x WHERE x.pass_id=p.id AND x.state='active')
      AND NOT EXISTS(SELECT 1 FROM admission_units x WHERE x.scope_id=e.id AND x.pass_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM pass_profile_policies x WHERE x.pass_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM pass_rolling x WHERE x.pass_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM credential_bindings x WHERE x.pass_id=p.id AND x.state='active')
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
      AND EXISTS(SELECT 1 FROM scan_event_templates link WHERE link.event_id=e.id AND link.template_id=p.template_id)`,
    [actor.orgId, ticketId, actor.event?.id],
  );
}

export interface Allocation {
  id: string;
  pass_id: string;
  ticket_id: string;
  operation_key: string;
  generation: number;
  state: 'active' | 'closed';
  manifest: string;
  signature: string;
  spent: number | null;
  close_digest: string | null;
}
export function readAllocation(
  db: D1Database,
  actor: ScanActor,
  lookup: { id: string } | { operationKey: string },
) {
  const key = 'id' in lookup ? 'id' : 'operation_key';
  return first<Allocation>(
    db,
    `SELECT id,pass_id,ticket_id,operation_key,generation,state,manifest,signature,spent,close_digest
    FROM admission_allocations WHERE org_id=? AND mode='test' AND scope_id=? AND scanner_id=? AND session_id=? AND ${key}=?`,
    [
      actor.orgId,
      actor.event?.id,
      actor.scanner?.id,
      actor.scanningSession?.id,
      'id' in lookup ? lookup.id : lookup.operationKey,
    ],
  );
}

export const signedAllocation = (row: Allocation) =>
  SignedUnitSchema.parse({ manifest: JSON.parse(row.manifest), signature: row.signature });

export async function reserveAllocation(
  ctx: ServiceContext,
  actor: ScanActor,
  t: Ticket,
  operationKey: string,
  keyId: string,
  lease: SignedUnit,
) {
  const m = lease.manifest;
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.unit_reserve',
    now,
    templateId: t.templateId,
    target: t.passId,
    tables: ['admission_allocations'],
    checks: [
      passTemplateUsableCheck(t.passId),
      rowIs('passes', t.passId, {
        template_id: t.templateId,
        template_version: t.templateVersion,
        connection_id: null,
        owner_generation: t.ownerGeneration,
        credential_generation: t.credentialGeneration,
        lifecycle_generation: t.lifecycleGeneration,
        scan_code: t.scanCodeDigest,
        profile_required: 0,
        status: 'active',
      }),
      rowIs('ticket_reservations', t.ticketId, {
        scope_id: m.scopeId,
        pass_id: t.passId,
        revision: t.ticketRevision,
        state: 'held',
      }),
      rowIs('scan_tag_seal_keys', keyId, {
        purpose: 'roster',
        revoked_at: null,
        public_key: m.issuerKey,
      }),
      tenantCheck(
        'lineage',
        `(SELECT count(*) FROM admission_capacity cap
        WHERE cap.org_id={org} AND cap.mode={mode} AND cap.scope_id=? AND cap.maximum>cap.committed+cap.delegated)=2
        AND NOT EXISTS(SELECT 1 FROM admission_allocations x WHERE x.org_id={org} AND x.mode={mode}
          AND x.state='active' AND (x.pass_id=? OR x.scanner_id=?))`,
        [m.scopeId, t.passId, m.scannerId],
      ),
    ],
  });
  g.insertSelect(
    'admission_allocations',
    [
      'id',
      'scope_id',
      'pass_id',
      'ticket_id',
      'ticket_revision',
      'owner_generation',
      'credential_generation',
      'lifecycle_generation',
      'scanner_id',
      'scanner_generation',
      'session_id',
      'session_generation',
      'event_generation',
      'config_generation',
      'generation',
      'key_id',
      'reader_key',
      'issued_at',
      'expires_at',
      'operation_key',
      'manifest',
      'signature',
      'state',
    ],
    [
      m.id,
      m.scopeId,
      t.passId,
      t.ticketId,
      t.ticketRevision,
      t.ownerGeneration,
      t.credentialGeneration,
      t.lifecycleGeneration,
      m.scannerId,
      m.scannerGeneration,
      m.sessionId,
      m.sessionGeneration,
      m.eventGeneration,
      m.configGeneration,
      m.generation,
      keyId,
      m.readerKey,
      m.issuedAt,
      m.expiresAt,
      operationKey,
      JSON.stringify(m),
      lease.signature,
      'active',
    ],
  );
  g.assert('lineage', [
    exists('admission_allocations', { id: m.id, state: 'active', generation: m.generation }),
  ]);
  await g.commit();
}

export async function closeAllocation(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Allocation,
  close: UnitClose,
  digest: string,
) {
  const now = ctx.clock.now();
  const m = signedAllocation(row).manifest;
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.unit_close',
    now,
    target: row.pass_id,
    tables: ['admission_allocations', 'admission_allocation_receipts'],
    checks: [
      passTemplateUsableCheck(row.pass_id),
      rowIs('admission_allocations', row.id, {
        state: 'active',
        scanner_id: m.scannerId,
        session_id: m.sessionId,
        pass_id: row.pass_id,
        generation: m.generation,
        manifest: row.manifest,
        signature: row.signature,
      }),
      tenantCheck(
        'lineage',
        `EXISTS (SELECT 1 FROM admission_allocations unit JOIN passes p ON p.id=unit.pass_id
        JOIN ticket_reservations ticket ON ticket.id=unit.ticket_id AND ticket.pass_id=p.id
        WHERE unit.org_id={org} AND unit.mode={mode} AND unit.id=?
          AND p.owner_generation=unit.owner_generation AND p.credential_generation=unit.credential_generation
          AND p.lifecycle_generation=unit.lifecycle_generation AND p.profile_required=0
          AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
          AND ticket.state='held' AND ticket.revision=unit.ticket_revision
          AND EXISTS(SELECT 1 FROM scan_tag_seal_keys key WHERE key.id=unit.key_id
            AND key.org_id={org} AND key.mode={mode} AND key.purpose='roster'
            AND key.revoked_at IS NULL AND key.public_key=? AND key.valid_from<=unit.issued_at
            AND key.valid_until>=unit.expires_at)
          AND p.connection_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM pass_check_in rule WHERE rule.pass_id=p.id)
          AND NOT EXISTS(SELECT 1 FROM pass_profile_policies pin WHERE pin.pass_id=p.id)
          AND NOT EXISTS(SELECT 1 FROM credential_bindings bind WHERE bind.pass_id=p.id AND bind.state='active')
          AND NOT EXISTS(SELECT 1 FROM pass_rolling roll WHERE roll.pass_id=p.id)
          AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending'))`,
        [row.id, m.issuerKey],
      ),
    ],
  });
  if (close.receipt) {
    const r = close.receipt;
    g.insertSelect(
      'admission_allocation_receipts',
      [
        'id',
        'scope_id',
        'allocation_id',
        'generation',
        'sequence',
        'operation_key',
        'proof_digest',
        'observed_at',
      ],
      [ctx.ids.id(), m.scopeId, row.id, row.generation, r.sequence, r.operationKey, digest, r.at],
    );
  }
  g.update('admission_allocations', {
    where: { id: row.id, state: 'active', generation: row.generation },
    set: { state: 'closed', closed_at: now, spent: close.sequence, close_digest: digest },
  });
  g.assert('lineage', [
    exists('admission_allocations', {
      id: row.id,
      state: 'closed',
      close_digest: digest,
      spent: close.sequence,
    }),
  ]);
  await g.commit();
}
