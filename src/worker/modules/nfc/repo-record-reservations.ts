import type { RecordSubject } from '../../../shared/credential-offline-subjects.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  type Administrator,
  recordGrant,
  type TrustRow,
} from '../credential-offline/repo-record-trust.ts';
import { membershipCapability } from '../passes/repo-authority.ts';
import { type CatalogRow, current } from './repo-record-issues.ts';
import { type JobRow, jobUnlapsedSql } from './repo-tag-jobs.ts';

export interface Reservation {
  id: string;
  binding_id: string;
  job_id: string;
  step: number;
  actor: string;
  catalog_id: string;
  handle: string;
  serial: number;
  request_digest: string;
  body: string;
  issued_at: number;
  expires_at: number;
  state: 'reserved' | 'signed' | 'revoked';
  signature: string | null;
}

export interface Target {
  profile: string;
  tag_id: string;
  tag_ref: string;
  pass_id: string;
  carrier_id: string;
  ready_until: number | null;
  template_id: string;
}

export interface Scope {
  subject: RecordSubject;
  target: Target;
  trust: TrustRow;
  catalog: CatalogRow;
  job?: JobRow;
  exposure: { catalog: number; product: number; cap: number } | null;
}

export function target(db: D1Database, orgId: string, bindingId: string) {
  return first<Target>(
    db,
    `SELECT c.profile, t.id AS tag_id, t.tag_ref, b.pass_id, b.carrier_id, ca.ends_at AS ready_until,p.template_id
    FROM credential_bindings b JOIN carriers c ON c.id = b.carrier_id
    JOIN carrier_assignments ca ON ca.id = b.assignment_id
    JOIN carrier_environments e ON e.id = b.credential_id JOIN nfc_tags t ON t.id = e.tag_id
    JOIN passes p ON p.id=b.pass_id AND p.org_id=b.org_id AND p.mode=b.mode
    WHERE b.org_id = ? AND b.mode = 'test' AND b.id = ? AND b.state = 'active'`,
    [orgId, bindingId],
  );
}

export function prior(db: D1Database, orgId: string, bindingId: string) {
  return first<Reservation>(
    db,
    `SELECT * FROM tag_record_issues
    WHERE org_id = ? AND mode = 'test' AND binding_id = ? ORDER BY serial DESC LIMIT 1`,
    [orgId, bindingId],
  );
}

export function byStep(db: D1Database, orgId: string, jobId: string, step: number) {
  return first<Reservation>(
    db,
    `SELECT * FROM tag_record_issues
    WHERE org_id = ? AND mode = 'test' AND job_id = ? AND step = ?`,
    [orgId, jobId, step],
  );
}

function checks(
  { subject: s, target: t, trust, catalog, job }: Scope,
  now: number,
  expiresAt: number,
) {
  return [
    ...current(trust, catalog),
    ...(job
      ? [
          tenantCheck(
            'lineage',
            `EXISTS (SELECT 1 FROM nfc_tag_jobs j
      JOIN scanners scanner ON scanner.id=j.scanner_id AND scanner.org_id={org} AND scanner.mode={mode}
        AND scanner.device_role='scan' AND scanner.kind='device' AND scanner.revoked_at IS NULL
        AND scanner.paused_at IS NULL AND scanner.expires_at>?
      JOIN passes p ON p.id=j.pass_id AND p.org_id={org} AND p.mode={mode}
        AND p.profile_required=0 AND p.template_id=?
      WHERE j.org_id={org} AND j.mode={mode} AND j.id=? AND j.scanner_id=? AND j.pass_id=?
        AND j.created_by_type='user' AND j.created_by_id=? AND j.creator_epoch=?
        AND j.compact=1 AND j.kind='write' AND j.binding='pass' AND j.lock='none' AND j.target_count=1
        AND j.done_count=0 AND j.ended_at IS NULL AND (j.tag_id IS NULL OR j.tag_id=?)
        AND ${jobUnlapsedSql('j')})`,
            [
              now,
              t.template_id,
              job.id,
              job.scannerId,
              t.pass_id,
              job.createdById,
              job.creatorEpoch,
              t.tag_id,
              now,
            ],
          ),
        ]
      : []),
    rowIs('credential_bindings', s.bindingId, {
      state: 'active',
      pass_id: t.pass_id,
      carrier_id: t.carrier_id,
      assignment_id: s.assignmentId,
      assignment_generation: s.assignmentGeneration,
      credential_id: s.credentialId,
      owner_generation: s.ownerGeneration,
      credential_generation: s.credentialGeneration,
    }),
    rowIs('carriers', t.carrier_id, {
      custody_state: 'assigned',
      generation: s.assignmentGeneration,
      profile: t.profile,
    }),
    rowIs('carrier_environments', s.credentialId, {
      state: 'commissioned',
      carrier_id: t.carrier_id,
      tag_id: t.tag_id,
    }),
    rowIs('nfc_tags', t.tag_id, { status: 'active', lost_at: null, tag_ref: t.tag_ref }),
    rowIs('passes', t.pass_id, {
      status: 'active',
      removed_at: null,
      deleted_at: null,
      test_data_quarantined: 0,
      owner_generation: s.ownerGeneration,
      credential_generation: s.credentialGeneration,
    }),
    tenantCheck(
      'lineage',
      `EXISTS (SELECT 1 FROM carrier_assignments ca
      WHERE ca.org_id = {org} AND ca.mode = {mode} AND ca.id = ? AND ca.generation = ?
      AND ca.closed_at IS NULL AND ca.starts_at <= ? AND (ca.ends_at IS NULL OR ca.ends_at >= ?))`,
      [s.assignmentId, s.assignmentGeneration, now, expiresAt],
    ),
    tenantCheck(
      'lineage',
      `NOT EXISTS (SELECT 1 FROM pass_credential_transfers tr
      WHERE tr.org_id = {org} AND tr.mode = {mode} AND tr.pass_id = ? AND tr.state = 'pending')`,
      [t.pass_id],
    ),
  ];
}

export async function reserve(
  ctx: ServiceContext,
  admin: Administrator,
  scope: Scope,
  row: Reservation,
) {
  const s = scope.subject;
  const g = recordGrant(ctx, admin, 'reserve', [
    ...(scope.job ? [membershipCapability(admin.membershipId, 'passes:operate')] : []),
    ...checks(scope, ctx.clock.now(), row.expires_at),
    tenantCheck(
      'stale',
      `NOT EXISTS (SELECT 1 FROM tag_record_issues i
      WHERE i.org_id = {org} AND i.mode = {mode} AND i.binding_id = ? AND i.expires_at > ?)`,
      [s.bindingId, ctx.clock.now()],
    ),
  ]);
  g.insertSelect(
    'tag_record_issues',
    [
      'id',
      'binding_id',
      'assignment_id',
      'assignment_generation',
      'credential_id',
      'owner_generation',
      'credential_generation',
      'catalog_id',
      'job_id',
      'step',
      'actor',
      'request_digest',
      'handle',
      'serial',
      'body',
      'issued_at',
      'expires_at',
    ],
    [
      row.id,
      s.bindingId,
      s.assignmentId,
      s.assignmentGeneration,
      s.credentialId,
      s.ownerGeneration,
      s.credentialGeneration,
      row.catalog_id,
      row.job_id,
      row.step,
      admin.userId,
      row.request_digest,
      row.handle,
      row.serial,
      row.body,
      row.issued_at,
      row.expires_at,
    ],
  );
  if (scope.exposure) {
    const { catalog, product, cap } = scope.exposure;
    g.insertSelect(
      'tag_record_exposures',
      ['issue_id', 'trust_id', 'catalog', 'product', 'cap'],
      [row.id, scope.trust.id, catalog, product, cap],
    );
  }
  await g.commit();
}

export async function store(
  ctx: ServiceContext,
  admin: Administrator,
  scope: Scope,
  row: Reservation,
  signature: string,
) {
  const g = recordGrant(ctx, admin, 'sign', [
    ...(scope.job ? [membershipCapability(admin.membershipId, 'passes:operate')] : []),
    ...checks(scope, ctx.clock.now(), row.expires_at),
  ]);
  g.update('tag_record_issues', {
    where: {
      id: row.id,
      state: 'reserved',
      request_digest: row.request_digest,
      actor: admin.userId,
    },
    set: { state: 'signed', signature },
    require: 'one',
  });
  await g.commit();
}

export async function revoke(ctx: ServiceContext, admin: Administrator, id: string) {
  const g = recordGrant(ctx, admin, 'revoke', []);
  g.update('tag_record_issues', {
    where: { id, state: 'reserved', actor: admin.userId },
    set: { state: 'revoked', signature: null },
    require: 'one',
  });
  await g.commit();
}

export async function recheck(
  ctx: ServiceContext,
  admin: Administrator,
  scope: Scope,
  row: Reservation,
) {
  const g = recordGrant(ctx, admin, 'sign', [
    ...(scope.job ? [membershipCapability(admin.membershipId, 'passes:operate')] : []),
    ...checks(scope, ctx.clock.now(), row.expires_at),
    rowIs('tag_record_issues', row.id, {
      state: 'signed',
      actor: admin.userId,
      request_digest: row.request_digest,
    }),
  ]);
  await g.commit();
}

export { deniedRecordIds } from './repo-record-denials.ts';

/** A managed carrier remains exclusive even when a reader only supplies its UID. */
export const uncommissioned = (ref: string) =>
  tenantCheck(
    'lineage',
    `NOT EXISTS (SELECT 1 FROM carriers c
    WHERE c.org_id = {org} AND c.mode = {mode} AND c.inventory_ref = ?)`,
    [ref],
  );

export async function recordJobTarget(
  db: D1Database,
  orgId: string,
  jobId: string,
  userId: string,
  passId: string,
  resource: string,
) {
  return first<{ template_id: string; template_version: string }>(
    db,
    `SELECT p.template_id,p.template_version FROM nfc_tag_jobs j JOIN passes p ON p.id=j.pass_id
    WHERE j.org_id=? AND j.mode='test' AND j.id=? AND j.created_by_type='user' AND j.created_by_id=?
      AND j.compact=1 AND j.kind='write' AND j.binding='pass' AND j.lock='none' AND j.target_count=1
      AND j.state IN ('pending','active') AND j.ended_at IS NULL AND p.id=? AND p.template_id=?
      AND p.org_id=j.org_id AND p.mode=j.mode
      AND p.profile_required=0 AND p.status='active' AND p.removed_at IS NULL AND p.deleted_at IS NULL
      AND p.test_data_quarantined=0 AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers tr
        WHERE tr.pass_id=p.id AND tr.state='pending')`,
    [orgId, jobId, userId, passId, resource],
  );
}

export const previouslyActivated = (db: D1Database, orgId: string, id: string) =>
  first(
    db,
    `SELECT issue_id FROM tag_record_activations WHERE org_id=? AND mode='test' AND issue_id=?
      AND ended_at IS NULL`,
    [orgId, id],
  );
