import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { all, first } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GUEST_CODE_SENTINEL, type GuestCodeSeal } from './guest-code-seal.ts';
import { upsertGuestCodeSeal } from './repo-guest-code-seal.ts';
import {
  type PreparedConversion,
  pendingJsonSet,
  readPendingJson,
  rewriteVersionTexts,
  type VersionTexts,
} from './repo-scan-code-at-rest.ts';

type Db = D1Database;

/** A pass that has a digest row, no seal and no mark in its input: its guest code is still in the input. */
const UNSEALED = `EXISTS (SELECT 1 FROM pass_guest_codes c WHERE c.pass_id = q.id AND c.org_id = q.org_id)
  AND NOT EXISTS (SELECT 1 FROM pass_guest_code_seals s WHERE s.pass_id = q.id)
  AND instr(q.personalization, '${GUEST_CODE_SENTINEL}') = 0`;

/** The next page of passes still holding a guest code in their input, after `after` in id order. */
export async function unsealedGuestPage(db: Db, after: string, limit: number): Promise<string[]> {
  const rows = await all<{ id: string }>(
    db,
    `SELECT q.id FROM passes q WHERE q.id > ? AND ${UNSEALED} ORDER BY q.id LIMIT ?`,
    [after, limit],
  );
  return rows.map((r) => r.id);
}

export async function countUnsealedGuests(db: Db): Promise<number> {
  const row = await first<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM passes q WHERE ${UNSEALED}`,
  );
  return row?.n ?? 0;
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
  seal: GuestCodeSeal;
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
  upsertGuestCodeSeal(g, plan.passId, plan.version, plan.seal);
  const before = plan.versions.map((v) => rewriteVersionTexts(db, plan.passId, plan.rowVersion, v));
  return { grant: g, before };
}

const NONE_LEFT: Check = {
  reason: 'lineage',
  ok: () => `NOT EXISTS (SELECT 1 FROM passes q WHERE ${UNSEALED})`,
};

/** Records the finish, only while no pass still holds a guest code in its input. False when the check refuses. */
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
