import { all, batch, first, type SqlValue, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';

export interface BrandRow {
  id: string;
  org_id: string;
  name: string;
  branding: string;
  status: 'active' | 'archived';
  revision: number;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
  templates: number;
}

const COLUMNS = `b.id, b.org_id, b.name, b.branding, b.status, b.revision, b.created_at, b.updated_at, b.archived_at,
  (SELECT COUNT(*) FROM templates t WHERE t.brand_id = b.id AND t.status != 'deleted') AS templates`;

/** Oldest first by id (UUIDv7); the cursor is the last id of the page before. */
export function listBrands(
  db: D1Database,
  orgId: string,
  page: { after?: string | undefined; limit: number },
): Promise<BrandRow[]> {
  return all<BrandRow>(
    db,
    `SELECT ${COLUMNS} FROM brands b WHERE b.org_id = ?${page.after ? ' AND b.id > ?' : ''} ORDER BY b.id LIMIT ?`,
    page.after ? [orgId, page.after, page.limit] : [orgId, page.limit],
  );
}

export function getBrand(db: D1Database, orgId: string, id: string): Promise<BrandRow | null> {
  return first<BrandRow>(db, `SELECT ${COLUMNS} FROM brands b WHERE b.org_id = ? AND b.id = ?`, [
    orgId,
    id,
  ]);
}

/** A live managed Apple identity or Google issuer is issued under the brand's name. */
export async function brandHasLiveIdentity(
  db: D1Database,
  orgId: string,
  brandId: string,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT (SELECT COUNT(*) FROM signing_identities
        WHERE org_id = ? AND brand_id = ? AND provenance = 'managed' AND retired_at IS NULL)
      + (SELECT COUNT(*) FROM wallet_credentials
        WHERE scope = 'org' AND org_id = ? AND brand_id = ? AND provenance = 'managed'
          AND revoked_at IS NULL AND retired_at IS NULL) AS n`,
    [orgId, brandId, orgId, brandId],
  );
  return (row?.n ?? 0) > 0;
}

export async function countActiveBrands(db: D1Database, orgId: string): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM brands WHERE org_id = ? AND status = 'active'",
    [orgId],
  );
  return row?.n ?? 0;
}

const written = (r: D1Result | undefined): number => r?.meta.changes ?? 0;

/** The count is in the insert, so two requests at the last slot cannot both land. False: no free slot. */
export async function insertBrand(
  db: D1Database,
  ctx: ServiceContext,
  b: {
    id: string;
    orgId: string;
    name: string;
    branding: string;
    maxBrands: number;
    now: number;
    audit: AuditEntry;
  },
): Promise<boolean> {
  const [insert] = await batch(db, [
    stmt(
      db,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       SELECT ?, ?, ?, ?, 'active', 1, ?, ? WHERE (SELECT COUNT(*) FROM brands WHERE org_id = ? AND status = 'active') < ?`,
      [b.id, b.orgId, b.name, b.branding, b.now, b.now, b.orgId, b.maxBrands],
    ),
    auditStmtWhere(db, ctx, b.audit, 'EXISTS (SELECT 1 FROM brands WHERE id = ?)', [b.id]),
  ]);
  return written(insert) > 0;
}

/** Applies only to the revision the caller read. False: the brand changed or is not active. */
export async function updateBrand(
  db: D1Database,
  ctx: ServiceContext,
  b: {
    id: string;
    orgId: string;
    name: string;
    branding: string;
    revision: number;
    now: number;
    audit: AuditEntry;
    /** Lets a takedown change an archived brand (an image delete); other edits need an active one. */
    archivedOk?: boolean;
  },
): Promise<boolean> {
  const [update] = await batch(db, [
    stmt(
      db,
      `UPDATE brands SET name = ?, branding = ?, revision = revision + 1, updated_at = ?
       WHERE id = ? AND org_id = ? AND revision = ?${b.archivedOk ? '' : " AND status = 'active'"}`,
      [b.name, b.branding, b.now, b.id, b.orgId, b.revision],
    ),
    auditStmtWhere(
      db,
      ctx,
      b.audit,
      'EXISTS (SELECT 1 FROM brands WHERE id = ? AND revision = ?)',
      [b.id, b.revision + 1] as SqlValue[],
    ),
  ]);
  return written(update) > 0;
}

/** Archives an active brand nothing uses (no template, no current Live release, no Live pass); the check and the write are one statement. */
export async function archiveBrand(
  db: D1Database,
  ctx: ServiceContext,
  b: { id: string; orgId: string; now: number; audit: AuditEntry },
): Promise<boolean> {
  const [archive] = await batch(db, [
    stmt(
      db,
      `UPDATE brands SET status = 'archived', archived_at = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND org_id = ? AND status = 'active'
         AND NOT EXISTS (SELECT 1 FROM templates t WHERE t.brand_id = brands.id AND t.status != 'deleted')
         AND NOT EXISTS (SELECT 1 FROM template_releases r WHERE r.brand_id = brands.id AND r.mode = 'live'
           AND NOT EXISTS (SELECT 1 FROM template_releases n WHERE n.template_id = r.template_id
             AND n.mode = r.mode AND n.provider = r.provider AND n.generation > r.generation))
         AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.brand_id = brands.id AND p.mode = 'live'
           AND p.status = 'active' AND p.deleted_at IS NULL)`,
      [b.now, b.now, b.id, b.orgId],
    ),
    auditStmtWhere(
      db,
      ctx,
      b.audit,
      "EXISTS (SELECT 1 FROM brands WHERE id = ? AND status = 'archived' AND archived_at = ?)",
      [b.id, b.now],
    ),
  ]);
  return written(archive) > 0;
}
