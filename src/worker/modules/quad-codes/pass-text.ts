import type { Mode } from '../../../shared/contracts/common.ts';
import { quadText } from '../../../shared/quad-code.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { quadOf, quadRefOf } from './derive.ts';
import { staticQuadEligible } from './repo.ts';

interface LiveRow {
  gen: number;
  salt: number;
  key_version: number;
  ref: string;
  mode: Mode;
}

async function liveRow(db: D1Database, orgId: string, passId: string): Promise<LiveRow | null> {
  return first<LiveRow>(
    db,
    `SELECT q.gen, q.salt, q.key_version, q.quad_ref AS ref, p.mode FROM pass_quad_codes q
     JOIN passes p ON p.id = q.pass_id AND p.org_id = q.org_id
     WHERE q.org_id = ? AND q.pass_id = ? AND q.source = 'pass' AND q.retired_at IS NULL`,
    [orgId, passId],
  );
}

/**
 * `XXXX XXXX` of a pass's live static row for a scan code, derived at emit; null when the pass has no row, rolls
 * or holds a guest code, or when the row was made for another scan code (a rotation not yet written).
 * Pure reads: no key material is stored.
 */
export async function passQuadText(
  ctx: Pick<ServiceContext, 'env'>,
  pass: { id: string; orgId: string },
  fullKey: string,
): Promise<string | null> {
  const row = await liveRow(ctx.env.DB, pass.orgId, pass.id);
  if (!row || !(await staticQuadEligible(ctx.env.DB, pass.orgId, pass.id))) return null;
  const q = await quadOf(ctx.env, {
    source: 'pass',
    orgId: pass.orgId,
    mode: row.mode,
    fullKey,
    gen: row.gen,
    salt: row.salt,
    keyVersion: row.key_version,
  });
  return (await quadRefOf(ctx.env, pass.orgId, row.mode, q, row.key_version)) === row.ref
    ? quadText(q)
    : null;
}
