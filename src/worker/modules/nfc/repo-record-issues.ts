import type { RecordSnapshot } from '../../../shared/contracts/credential-offline.ts';
import { type Grant, grantedBatch } from '../../platform/authority.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  type Administrator,
  type ApprovalRow,
  approvalChecks,
  authorFields,
  recordGrant,
  type TrustRow,
} from '../credential-offline/repo-record-trust.ts';
import { completeDenials } from './repo-record-denials.ts';

export interface CatalogRow extends ApprovalRow {
  trust_id: string;
  snapshot: string;
  issued_at: number;
}

export const catalogById = (db: D1Database, orgId: string, id: string) =>
  first<CatalogRow>(
    db,
    "SELECT * FROM tag_record_catalogs WHERE id = ? AND org_id = ? AND mode = 'test'",
    [id, orgId],
  );

export const latestCatalog = (db: D1Database, orgId: string, trustId: string) =>
  first<CatalogRow>(
    db,
    `SELECT * FROM tag_record_catalogs WHERE org_id = ? AND mode = 'test'
    AND trust_id = ? AND approved_at IS NOT NULL ORDER BY issued_at DESC LIMIT 1`,
    [orgId, trustId],
  );

export const current = (trust: TrustRow, prior: CatalogRow | null) => [
  tenantCheck(
    'stale',
    `EXISTS(SELECT 1 FROM tag_record_trust t WHERE t.id = ?
    AND t.org_id = {org} AND t.mode = {mode} AND t.approved_at IS NOT NULL
    AND t.compromised_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM tag_record_trust n WHERE n.org_id = {org} AND n.mode = {mode}
        AND n.audience = t.audience AND n.profile = t.profile AND n.approved_at IS NOT NULL
        AND n.epoch > t.epoch))`,
    [trust.id],
  ),
  tenantCheck(
    'stale',
    `(SELECT max(c.issued_at) FROM tag_record_catalogs c WHERE c.trust_id = ?
    AND c.org_id = {org} AND c.mode = {mode} AND approved_at IS NOT NULL) IS ?`,
    [trust.id, prior?.issued_at ?? null],
  ),
];

export async function stageCatalog(
  ctx: ServiceContext,
  admin: Administrator,
  id: string,
  trust: TrustRow,
  prior: CatalogRow | null,
  snapshot: RecordSnapshot,
  digest: string,
) {
  const g = recordGrant(ctx, admin, 'propose_catalog', current(trust, prior));
  g.insertSelect(
    'tag_record_catalogs',
    [
      'id',
      'trust_id',
      'digest',
      'snapshot',
      'issued_at',
      'watermark',
      'author',
      'author_membership',
      'author_revision',
      'proposed_at',
    ],
    [
      id,
      trust.id,
      digest,
      JSON.stringify(snapshot),
      snapshot.issuedAt,
      snapshot.denialWatermark,
      ...authorFields(admin, ctx.clock.now()),
    ],
  );
  await g.commit();
}

export async function approveCatalog(
  ctx: ServiceContext,
  admin: Administrator,
  row: CatalogRow,
  trust: TrustRow,
  prior: CatalogRow | null,
  seals: Grant | null,
) {
  const g = recordGrant(ctx, admin, 'approve_catalog', [
    ...current(trust, prior),
    ...approvalChecks('tag_record_catalogs', row),
    completeDenials(row.id, ctx.clock.now()),
  ]);
  g.update('tag_record_catalogs', {
    where: { id: row.id, digest: row.digest, approved_at: null },
    set: { approver: admin.userId, approved_at: ctx.clock.now() },
    require: 'one',
  });
  await grantedBatch(ctx.env.DB, seals ? [g, seals] : [g]);
}
