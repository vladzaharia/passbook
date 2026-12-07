import type { Check } from '../../platform/authority-checks.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { first } from '../../platform/db.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { RACE_TEMPLATE_STATUS } from '../scan/race-tags.ts';
import type { TemplateAuthority } from './access.ts';
import type { TemplateRow } from './repo.ts';
import { historyIs, noApprovedLiveHead, noPasses } from './repo-grant-checks.ts';
import { type TemplateGrantOptions, templateGrant } from './repo-grants.ts';

const history = `(EXISTS (SELECT 1 FROM template_candidates WHERE template_id = templates.id)
    OR EXISTS (SELECT 1 FROM template_releases WHERE template_id = templates.id))`;

export async function hasTemplateHistory(db: D1Database, id: string): Promise<boolean> {
  const row = await first<{ found: number }>(
    db,
    `SELECT 1 AS found FROM templates WHERE id = ? AND ${history}`,
    [id],
  );
  return !!row;
}

const CODES = {
  lineage: 'TEMPLATE_VERSION_CONFLICT',
  stale: 'TEMPLATE_VERSION_CONFLICT',
  config: 'TEMPLATE_VERSION_CONFLICT',
};

/** The row as authorized: an org template is matched through the grant, a shared one by `org_id IS NULL`. */
function target(row: TemplateRow, authority: TemplateAuthority, id = row.id) {
  return {
    id,
    status: row.status,
    origin: 'uploaded',
    ...(authority.kind === 'platform' ? { org_id: null } : {}),
  };
}

/**
 * Runs a template write that may lose a race: a changed row or authority returns false and the caller
 * classifies it (404 mask, 403, 409 or its fallback). Any other failure propagates.
 */
async function attempt(write: () => Promise<boolean>): Promise<boolean> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof ForbiddenError || error instanceof ConflictError) return false;
    throw error;
  }
}

/** Whether an approved Live release of the owning org is the head, so a rollback is the way back. */
export async function hasApprovedLiveHead(db: D1Database, templateId: string): Promise<boolean> {
  const row = await first<{ found: number }>(
    db,
    `SELECT 1 AS found FROM templates t WHERE t.id = ? AND t.org_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM template_releases r
         WHERE r.template_id = t.id AND r.org_id = t.org_id AND r.mode = 'live' AND r.provider = 'apple'
           AND r.source = 'approved'
           AND r.generation = (SELECT MAX(x.generation) FROM template_releases x
             WHERE x.template_id = r.template_id AND x.org_id = r.org_id
               AND x.mode = 'live' AND x.provider = 'apple'))`,
    [templateId],
  );
  return !!row;
}

export function archiveUploadedTemplate(
  ctx: ServiceContext,
  row: TemplateRow,
  authority: TemplateAuthority,
  now: number,
): Promise<boolean> {
  return attempt(async () => {
    const g = templateGrant(ctx, authority, 'archive', { target: row.id, codes: CODES });
    g.update('templates', {
      set: { status: 'archived', updated_at: maxNow(now) },
      where: target(row, authority),
      require: 'one',
      returning: ['id'],
      tag: RACE_TEMPLATE_STATUS,
    });
    return ((await g.commit())[0]?.results.length ?? 0) === 1;
  });
}

/** Restores an archived template that has no approved Live head to roll back to. */
export function restoreUploadedTemplate(
  ctx: ServiceContext,
  row: TemplateRow,
  authority: TemplateAuthority,
  now: number,
): Promise<boolean> {
  return attempt(async () => {
    const g = templateGrant(ctx, authority, 'restore', {
      target: row.id,
      codes: CODES,
      checks: [noApprovedLiveHead(row.id)],
    });
    g.update('templates', {
      set: { status: 'active', updated_at: maxNow(now) },
      where: target(row, authority),
      require: 'one',
      returning: ['id'],
    });
    return ((await g.commit())[0]?.results.length ?? 0) === 1;
  });
}

function deletion(
  ctx: ServiceContext,
  id: string,
  authority: TemplateAuthority,
  withHistory: boolean,
  extra: Check[] = [],
) {
  const options: TemplateGrantOptions = {
    target: id,
    codes: CODES,
    checks: [historyIs(id, withHistory), noPasses(id), ...extra],
  };
  return templateGrant(ctx, authority, withHistory ? 'soft_delete' : 'delete', options);
}

export function softDeleteUploadedTemplate(
  ctx: ServiceContext,
  row: TemplateRow,
  id: string,
  authority: TemplateAuthority,
  now: number,
  extra: Check[] = [],
): Promise<boolean> {
  return attempt(async () => {
    const g = deletion(ctx, id, authority, true, extra);
    g.update('templates', {
      set: { status: 'deleted', updated_at: maxNow(now) },
      where: target(row, authority, id),
      require: 'one',
      returning: ['id'],
    });
    return ((await g.commit())[0]?.results.length ?? 0) === 1;
  });
}

/** A pass created after the check surfaces as a foreign-key error, which the caller classifies. */
export async function deleteUploadedTemplate(
  ctx: ServiceContext,
  row: TemplateRow,
  id: string,
  authority: TemplateAuthority,
  extra: Check[] = [],
): Promise<boolean> {
  return attempt(async () => {
    const g = deletion(ctx, id, authority, false, extra);
    g.delete('templates', {
      where: target(row, authority, id),
      require: 'one',
      returning: ['id'],
    });
    return ((await g.commit())[0]?.results.length ?? 0) === 1;
  });
}

/**
 * Offers an unassigned upload to every org, or stages it again. Only a platform grant writes it, and only
 * while the row is still an unassigned upload; orgs that already hold a release or candidate keep it.
 */
export async function shareTemplate(
  ctx: ServiceContext,
  row: TemplateRow,
  shared: boolean,
  authority: TemplateAuthority,
  now: number,
): Promise<boolean> {
  return attempt(async () => {
    const g = templateGrant(ctx, authority, shared ? 'share' : 'unshare', {
      target: row.id,
      codes: CODES,
    });
    g.update('templates', {
      set: { shared: shared ? 1 : 0, updated_at: maxNow(now) },
      where: { ...target(row, authority), blueprint: 0, shared: row.shared ? 1 : 0 },
      require: 'one',
      returning: ['id'],
    });
    return ((await g.commit())[0]?.results.length ?? 0) === 1;
  });
}

/** Sets the draft's brand; the row's org and status are matched as authorized and the brand org is a trigger. */
export async function setTemplateBrand(
  ctx: ServiceContext,
  row: TemplateRow,
  brandId: string | null,
  authority: TemplateAuthority,
  now: number,
): Promise<boolean> {
  return attempt(async () => {
    const g = templateGrant(ctx, authority, 'brand', { target: row.id, codes: CODES });
    g.update('templates', {
      set: { brand_id: brandId, updated_at: maxNow(now) },
      where: target(row, authority),
      require: 'one',
      returning: ['id'],
    });
    return ((await g.commit())[0]?.results.length ?? 0) === 1;
  });
}

/** Live passes of the template, and the brand of its newest Live release (null: the organization). */
export async function liveBrandFacts(
  db: D1Database,
  templateId: string,
): Promise<{ passes: number; brandId: string | null }> {
  const found = await first<{ passes: number; brandId: string | null }>(
    db,
    `SELECT (SELECT COUNT(*) FROM passes p WHERE p.template_id = ?1 AND p.mode = 'live'
         AND p.deleted_at IS NULL) AS passes,
       (SELECT r.brand_id FROM template_releases r WHERE r.template_id = ?1 AND r.mode = 'live'
         AND r.provider = 'apple' ORDER BY r.generation DESC LIMIT 1) AS brandId`,
    [templateId],
  );
  return found ?? { passes: 0, brandId: null };
}
