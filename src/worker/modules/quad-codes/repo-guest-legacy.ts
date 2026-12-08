import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import { all, first, stmt } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { commitConversions, type PreparedConversion } from '../passes/repo-scan-code-at-rest.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';

type Db = D1Database;

export { commitConversions };

const RAW_FIELD = (manifest: string) => `json_extract(${manifest}, '$.scan.roles.guestCode')`;
/** A template version's guest field: NULL when it has none or a name with a quote or backslash (it would break the JSON path). */
const FIELD_OF = (manifest: string) =>
  `(CASE WHEN typeof(${RAW_FIELD(manifest)}) = 'text' AND ${RAW_FIELD(manifest)} <> ''
     AND instr(${RAW_FIELD(manifest)}, '"') = 0 AND instr(${RAW_FIELD(manifest)}, char(92)) = 0 THEN ${RAW_FIELD(manifest)} END)`;
/** The template versions a pass has used: its current one and those of its unpurged history. */
const USED_VERSION = `(tv.version = COALESCE(q.template_version, (SELECT t.active_version FROM templates t WHERE t.id = q.template_id))
    OR tv.version IN (SELECT pv2.template_version FROM pass_versions pv2 WHERE pv2.pass_id = q.id AND pv2.purged_at IS NULL))`;
/** True when the input in `column` holds text in the guest field `field` that is neither empty nor the mark. */
const plain = (column: string, field: string) =>
  `(json_type(${column}, '$."' || ${field} || '"') = 'text' AND json_extract(${column}, '$."' || ${field} || '"') NOT IN ('', '${GUEST_CODE_SENTINEL}'))`;

/**
 * A pass whose input, or an unpurged version's, holds text in the guest field of any template version the pass
 * has used (a renamed field leaves text under its old key).
 */
const DIRTY = `passes q WHERE EXISTS (
    SELECT 1 FROM template_versions tv
    WHERE tv.template_id = q.template_id AND ${FIELD_OF('tv.manifest')} IS NOT NULL AND ${USED_VERSION}
      AND (${plain('q.personalization', FIELD_OF('tv.manifest'))} OR EXISTS (
        SELECT 1 FROM pass_versions pv WHERE pv.pass_id = q.id AND pv.purged_at IS NULL
          AND ${plain('pv.personalization', FIELD_OF('tv.manifest'))})))`;

/** The guest fields of the template versions a pass has used, plain identifiers only. */
export async function guestFieldsOf(db: Db, orgId: string, passId: string): Promise<string[]> {
  const rows = await all<{ field: string }>(
    db,
    `SELECT DISTINCT ${FIELD_OF('tv.manifest')} AS field FROM passes q
     JOIN template_versions tv ON tv.template_id = q.template_id
     WHERE q.id = ? AND q.org_id = ? AND ${FIELD_OF('tv.manifest')} IS NOT NULL AND ${USED_VERSION}`,
    [passId, orgId],
  );
  return rows.map((r) => r.field);
}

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
  personalization: string;
  json: string | null;
}

export async function versionTexts(db: Db, orgId: string, passId: string): Promise<VersionTexts[]> {
  const rows = await all<{ version: number; personalization: string; pass_json: string | null }>(
    db,
    `SELECT pv.version, pv.personalization, pv.pass_json
     FROM pass_versions pv JOIN passes q ON q.id = pv.pass_id
     WHERE pv.pass_id = ? AND q.org_id = ? AND pv.purged_at IS NULL ORDER BY pv.version`,
    [passId, orgId],
  );
  return rows.map((r) => ({
    version: r.version,
    personalization: r.personalization,
    json: r.pass_json,
  }));
}

export interface GuestConversionPlan {
  passId: string;
  orgId: string;
  mode: Mode;
  rowVersion: number;
  /** Whether the pass had a live guest row when the mark-or-empty choice was made; the write refuses if that changed. */
  live: boolean;
  personalization: string;
  pendingPassJson: string | null;
  versions: VersionTexts[];
}

/**
 * The pass's input and texts rewritten in one transaction. The version rewrites run first and land only while
 * the pass is as read (its row version, tenant and live guest row); the grant then refuses the whole batch
 * when the row changed.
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
    when: [
      (plan.live ? exists : notExists)('pass_quad_codes', {
        pass_id: plan.passId,
        source: 'guest',
        retired_at: null,
      }),
    ],
    require: 'one',
  });
  const before = plan.versions.map((v) =>
    stmt(
      db,
      `UPDATE pass_versions SET personalization = ?, pass_json = ?
       WHERE pass_id = ? AND version = ? AND purged_at IS NULL
         AND EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND p.row_version = ? AND p.org_id = ? AND p.mode = ?)
         AND (EXISTS (SELECT 1 FROM pass_quad_codes c WHERE c.pass_id = ? AND c.org_id = ? AND c.mode = ?
           AND c.source = 'guest' AND c.retired_at IS NULL)) = ?`,
      [
        v.personalization,
        v.json,
        plan.passId,
        v.version,
        plan.passId,
        plan.rowVersion,
        plan.orgId,
        plan.mode,
        plan.passId,
        plan.orgId,
        plan.mode,
        plan.live ? 1 : 0,
      ],
    ),
  );
  return { grant: g, before };
}

/** No pass is left in DIRTY beyond `known`, the number of already reported unreadable passes still in it. */
const noneBeyond = (known: number): Check => ({
  reason: 'lineage',
  ok: () => `(SELECT COUNT(*) FROM ${DIRTY}) <= ${Math.trunc(known)}`,
});

const PAGE = 500;

/**
 * Records the finish, only while no pass or version holds text in a guest field, except the passes that
 * `isKnown` accepts (unreadable ones). False when one is not accepted or a check refuses. The passes are
 * read in pages and the write carries a count, so neither grows with their number.
 */
export async function markGuestLegacyDone(
  ctx: ServiceContext,
  doneKey: string,
  isKnown: (id: string) => Promise<boolean>,
): Promise<boolean> {
  let after = '';
  let still = 0;
  for (;;) {
    const page = await dirtyGuestPage(ctx.env.DB, after, PAGE);
    for (const id of page) {
      if (!(await isKnown(id))) return false;
      still += 1;
    }
    if (page.length < PAGE) break;
    after = page[page.length - 1] as string;
  }
  return writeSystem(ctx, doneKey, true, [noneBeyond(still)]);
}

/** Saves where the job stopped (`after`) and what it has counted, so the next run resumes there. */
export async function saveGuestLegacyCursor(
  ctx: ServiceContext,
  key: string,
  cursor: GuestLegacyCursor,
): Promise<void> {
  await writeSystem(ctx, key, cursor, []);
}

export interface GuestLegacyCursor {
  after: string;
  retry: number;
}

export const cursorOf = (value: unknown): GuestLegacyCursor => {
  const c = (value ?? {}) as Partial<GuestLegacyCursor>;
  return {
    after: typeof c.after === 'string' ? c.after : '',
    retry: Number(c.retry) || 0,
  };
};

async function writeSystem(
  ctx: ServiceContext,
  key: string,
  value: unknown,
  checks: Check[],
): Promise<boolean> {
  const g = jobGrant(ctx, {
    purpose: 'platform.job.passes.guest_legacy',
    job: 'passes.guest_legacy',
    target: key,
    checks,
  });
  g.upsert(
    'settings',
    ['scope', 'key', 'value', 'updated_at'],
    ['system', key, JSON.stringify(value), ctx.clock.now()],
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
