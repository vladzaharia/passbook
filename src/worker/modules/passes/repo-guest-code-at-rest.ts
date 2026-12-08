import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { all, first, stmt } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GUEST_CODE_SENTINEL, type GuestCodeSeal } from './guest-code-seal.ts';
import { upsertGuestCodeSeal } from './repo-guest-code-seal.ts';
import type { PreparedConversion } from './repo-scan-code-at-rest.ts';

type Db = D1Database;

const FIELD_OF = (manifest: string) => `json_extract(${manifest}, '$.scan.roles.guestCode')`;
/** True when the input in `column` holds plaintext in the guest field `field`: a text that is neither empty nor the mark. */
const plain = (column: string, field: string) =>
  `(json_type(${column}, '$."' || ${field} || '"') = 'text' AND json_extract(${column}, '$."' || ${field} || '"') NOT IN ('', '${GUEST_CODE_SENTINEL}'))`;

/**
 * A pass whose input holds plaintext in its template's guest field, or one of whose unpurged versions holds
 * plaintext in the guest field of that version's own template version.
 */
const DIRTY = `passes q WHERE (EXISTS (
    SELECT 1 FROM template_versions tv WHERE tv.template_id = q.template_id
      AND tv.version = COALESCE(q.template_version, (SELECT t.active_version FROM templates t WHERE t.id = q.template_id))
      AND ${FIELD_OF('tv.manifest')} IS NOT NULL AND ${plain('q.personalization', FIELD_OF('tv.manifest'))})
  OR EXISTS (
    SELECT 1 FROM pass_versions pv JOIN template_versions vt ON vt.template_id = q.template_id AND vt.version = pv.template_version
    WHERE pv.pass_id = q.id AND pv.purged_at IS NULL
      AND ${FIELD_OF('vt.manifest')} IS NOT NULL AND ${plain('pv.personalization', FIELD_OF('vt.manifest'))}))`;

/** The next page of passes still holding a plaintext guest code, after `after` in id order. */
export async function unsealedGuestPage(db: Db, after: string, limit: number): Promise<string[]> {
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
  version: number;
}

export async function readGuestPass(db: Db, id: string): Promise<GuestPassRow | null> {
  const r = await first<{
    org_id: string;
    mode: Mode;
    template_id: string;
    template_version: string | null;
    personalization: string;
    row_version: number;
    version: number;
  }>(
    db,
    `SELECT org_id, mode, template_id, template_version, personalization,
       row_version, version FROM passes WHERE id = ?`,
    [id],
  );
  return r
    ? {
        orgId: r.org_id,
        mode: r.mode,
        templateId: r.template_id,
        templateVersion: r.template_version ?? undefined,
        personalization: JSON.parse(r.personalization) as Personalization,
        pendingPassJson: await readPendingJson(db, id),
        rowVersion: r.row_version,
        version: r.version,
      }
    : null;
}

export async function hasGuestDigestRow(
  db: Db,
  p: { id: string; orgId: string; mode: Mode },
  digest: string,
): Promise<boolean> {
  return (
    (await first(
      db,
      'SELECT 1 AS found FROM pass_guest_codes WHERE pass_id = ? AND org_id = ? AND mode = ? AND code_digest = ?',
      [p.id, p.orgId, p.mode, digest],
    )) !== null
  );
}

/** The pass's pending pass JSON, null when it has none. */
export async function readPendingJson(db: Db, passId: string): Promise<string | null> {
  const r = await first<{ pending_pass_json: string | null }>(
    db,
    'SELECT pending_pass_json FROM passes WHERE id = ?',
    [passId],
  );
  return r?.pending_pass_json ?? null;
}

/** The column set that writes a pending pass JSON; empty when there is none to write. */
export const pendingJsonSet = (json: string | null): { pending_pass_json?: string } =>
  json === null ? {} : { pending_pass_json: json };

export interface VersionTexts {
  version: number;
  /** The guest field of this version's own template version, null when it has none. */
  field: string | null;
  personalization: string;
  json: string | null;
}

/** Every unpurged version's input and JSON, with the guest field of its own template version. */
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

/** A version's input and JSON rewritten, landing only while the pass is still at `rowVersion`. */
export const rewriteVersionTexts = (db: Db, passId: string, rowVersion: number, v: VersionTexts) =>
  stmt(
    db,
    `UPDATE pass_versions SET personalization = ?, pass_json = ?
     WHERE pass_id = ? AND version = ? AND purged_at IS NULL
       AND EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND p.row_version = ?)`,
    [v.personalization, v.json, passId, v.version, passId, rowVersion],
  );

export async function hasGuestSealRow(db: Db, passId: string): Promise<boolean> {
  return (
    (await first(db, 'SELECT 1 AS found FROM pass_guest_code_seals WHERE pass_id = ?', [
      passId,
    ])) !== null
  );
}

/** Drops the pass's digest rows while the pass is still as read: its code is dead, so nothing finds it. */
const dropDigestRows = (db: Db, plan: GuestConversionPlan) =>
  stmt(
    db,
    `DELETE FROM pass_guest_codes WHERE pass_id = ? AND org_id = ?
       AND EXISTS (SELECT 1 FROM passes p WHERE p.id = ? AND p.row_version = ?)`,
    [plan.passId, plan.orgId, plan.passId, plan.rowVersion],
  );

/** What the conversion writes for one pass; every text is already rewritten. */
export interface GuestConversionPlan {
  passId: string;
  orgId: string;
  mode: Mode;
  rowVersion: number;
  version: number;
  personalization: string;
  pendingPassJson: string | null;
  versions: VersionTexts[];
  /** Null when nothing is sealed: the code had no digest row (it is emptied), or the pass has a seal. */
  seal: GuestCodeSeal | null;
  /** The code had no digest row: its place is emptied and the pass's digest rows go with it. */
  dead: boolean;
}

/**
 * The pass's seal and its input and JSON texts with the mark in the code's place, in one transaction. The
 * version rewrites run first and land only while the pass is as read; the grant then refuses the whole
 * batch when the row changed.
 */
export function prepareGuestConversion(
  ctx: ServiceContext,
  db: Db,
  plan: GuestConversionPlan,
): PreparedConversion {
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.passes.guest_code_at_rest',
    job: 'passes.guest_code_at_rest',
    orgId: plan.orgId,
    mode: plan.mode,
    target: plan.passId,
    checks: [rowIs('passes', plan.passId, { row_version: plan.rowVersion }, 'stale')],
  });
  g.update('passes', {
    set: {
      personalization: plan.personalization,
      ...pendingJsonSet(plan.pendingPassJson),
    },
    where: { id: plan.passId, row_version: plan.rowVersion },
    require: 'one',
  });
  if (plan.seal) upsertGuestCodeSeal(g, plan.passId, plan.version, plan.seal);
  const before = plan.versions.map((v) => rewriteVersionTexts(db, plan.passId, plan.rowVersion, v));
  if (plan.dead) before.push(dropDigestRows(db, plan));
  return { grant: g, before };
}

const NONE_LEFT: Check = {
  reason: 'lineage',
  ok: () => `NOT EXISTS (SELECT 1 FROM ${DIRTY})`,
};

/** Records the finish, only while no pass or version holds a plaintext guest code. False when the check refuses. */
export async function markGuestAtRestDone(ctx: ServiceContext, doneKey: string): Promise<boolean> {
  const g = jobGrant(ctx, {
    purpose: 'platform.job.passes.guest_code_at_rest',
    job: 'passes.guest_code_at_rest',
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
