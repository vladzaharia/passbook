import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { all, first, stmt } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { commitConversions, type PreparedConversion } from '../passes/repo-scan-code-at-rest.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';

type Db = D1Database;

export { commitConversions };

const FIELD_OF = (manifest: string) => `json_extract(${manifest}, '$.scan.roles.guestCode')`;
/** True when the input in `column` holds text in the guest field `field` that is neither empty nor the mark. */
const plain = (column: string, field: string) =>
  `(json_type(${column}, '$."' || ${field} || '"') = 'text' AND json_extract(${column}, '$."' || ${field} || '"') NOT IN ('', '${GUEST_CODE_SENTINEL}'))`;

/** A pass whose input, or an unpurged version's, holds text in the guest field of its own template version. */
const DIRTY = `passes q WHERE (EXISTS (
    SELECT 1 FROM template_versions tv WHERE tv.template_id = q.template_id
      AND tv.version = COALESCE(q.template_version, (SELECT t.active_version FROM templates t WHERE t.id = q.template_id))
      AND ${FIELD_OF('tv.manifest')} IS NOT NULL AND ${plain('q.personalization', FIELD_OF('tv.manifest'))})
  OR EXISTS (
    SELECT 1 FROM pass_versions pv JOIN template_versions vt ON vt.template_id = q.template_id AND vt.version = pv.template_version
    WHERE pv.pass_id = q.id AND pv.purged_at IS NULL
      AND ${FIELD_OF('vt.manifest')} IS NOT NULL AND ${plain('pv.personalization', FIELD_OF('vt.manifest'))}))`;

export async function dirtyGuestPage(db: Db, after: string, limit: number): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT q.id FROM ${DIRTY} AND q.id > ? ORDER BY q.id LIMIT ?`,
    [after, limit],
  );
  return rows.map((r) => r.id);
}

export interface GuestPassRow {
  orgId: string;
  mode: Mode;
  templateId: string;
  templateVersion: string | undefined;
  personalization: Personalization;
  pendingPassJson: string | null;
  rowVersion: number;
  live: boolean;
}

export async function readGuestPass(db: Db, id: string): Promise<GuestPassRow | null> {
  const r = await first<{
    org_id: string;
    mode: Mode;
    template_id: string;
    template_version: string | null;
    personalization: string;
    pending_pass_json: string | null;
    row_version: number;
    live: number;
  }>(
    db,
    `SELECT p.org_id, p.mode, p.template_id, p.template_version, p.personalization, p.pending_pass_json, p.row_version,
       EXISTS (SELECT 1 FROM pass_quad_codes c WHERE c.pass_id = p.id AND c.source = 'guest' AND c.retired_at IS NULL) AS live
     FROM passes p WHERE p.id = ?`,
    [id],
  );
  return r
    ? {
        orgId: r.org_id,
        mode: r.mode,
        templateId: r.template_id,
        templateVersion: r.template_version ?? undefined,
        personalization: JSON.parse(r.personalization) as Personalization,
        pendingPassJson: r.pending_pass_json,
        rowVersion: r.row_version,
        live: r.live === 1,
      }
    : null;
}

export interface VersionTexts {
  version: number;
  /** The guest field of this version's own template version, null when it has none. */
  field: string | null;
  personalization: string;
  json: string | null;
}

export async function versionTexts(db: Db, passId: string): Promise<VersionTexts[]> {
  const rows = await all<{
    version: number;
    personalization: string;
    pass_json: string | null;
    field: string | null;
  }>(
    db,
    `SELECT pv.version, pv.personalization, pv.pass_json, ${FIELD_OF('vt.manifest')} AS field
     FROM pass_versions pv
     JOIN passes q ON q.id = pv.pass_id
     LEFT JOIN template_versions vt ON vt.template_id = q.template_id AND vt.version = pv.template_version
     WHERE pv.pass_id = ? AND pv.purged_at IS NULL ORDER BY pv.version`,
    [passId],
  );
  return rows.map((r) => ({
    version: r.version,
    field: r.field,
    personalization: r.personalization,
    json: r.pass_json,
  }));
}

export interface GuestConversionPlan {
  passId: string;
  orgId: string;
  mode: Mode;
  rowVersion: number;
  personalization: string;
  pendingPassJson: string | null;
  versions: VersionTexts[];
}

/**
 * The pass's input and texts rewritten in one transaction. The version rewrites run first and land only while
 * the pass is as read; the grant then refuses the whole batch when the row changed.
 */
export function prepareGuestConversion(
  ctx: ServiceContext,
  db: Db,
  plan: GuestConversionPlan,
): PreparedConversion {
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.passes.guest_legacy',
    job: 'passes.guest_legacy',
    orgId: plan.orgId,
    mode: plan.mode,
    target: plan.passId,
    checks: [rowIs('passes', plan.passId, { row_version: plan.rowVersion }, 'stale')],
  });
  g.update('passes', {
    set: {
      personalization: plan.personalization,
      ...(plan.pendingPassJson === null ? {} : { pending_pass_json: plan.pendingPassJson }),
    },
    where: { id: plan.passId, row_version: plan.rowVersion },
    require: 'one',
  });
  const before = plan.versions.map((v) =>
    stmt(
      db,
      `UPDATE pass_versions SET personalization = ?, pass_json = ?
       WHERE pass_id = ? AND version = ? AND purged_at IS NULL
         AND EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND p.row_version = ?)`,
      [v.personalization, v.json, plan.passId, v.version, plan.passId, plan.rowVersion],
    ),
  );
  return { grant: g, before };
}

const NONE_LEFT: Check = {
  reason: 'lineage',
  ok: () => `NOT EXISTS (SELECT 1 FROM ${DIRTY})`,
};

/** Records the finish, only while no pass or version holds text in a guest field. False when the check refuses. */
export async function markGuestLegacyDone(ctx: ServiceContext, doneKey: string): Promise<boolean> {
  const g = jobGrant(ctx, {
    purpose: 'platform.job.passes.guest_legacy',
    job: 'passes.guest_legacy',
    target: doneKey,
    checks: [NONE_LEFT],
  });
  g.upsert(
    'settings',
    ['scope', 'key', 'value', 'updated_at'],
    ['system', doneKey, 'true', ctx.clock.now()],
    { update: ['value', 'updated_at'] },
  );
  try {
    await g.commit();
    return true;
  } catch (error) {
    if (error instanceof AppError && error.status < 500) return false;
    throw error;
  }
}
