import type { Mode } from '../../../shared/contracts/common.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteScansByIdStmt, testScanIdsBefore } from '../scan/repo-scans.ts';
import { sealHash, signPurge } from '../scan/retention-seal.ts';
import { goneSealsOfPurgedOrg, purgeStmts, type SealRow, sealsOf } from './repo-seal-purge.ts';

const SLICE = 1000;
const MAX_SLICES = 50;

/** The delete a purge belongs to: one mode, and the time every scan it lets go was created before. */
export interface SealWindow {
  mode: Mode;
  cutoff: number;
}

/** The creation time a UUIDv7 scan id carries, null for any other id. */
export function scanIdTime(id: string): number | null {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
    return null;
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}

/**
 * A seal the window may let go: its mode is the window's, its scan (while it exists) still has the seal's org
 * and mode, and its scan id was minted before the cutoff. The seal and the id are immutable, so a scan whose
 * `at`, `mode` or `org_id` was rewritten to fall inside the window is refused and stays for the audit.
 */
const signable = (s: SealRow, w: SealWindow): boolean => {
  const time = scanIdTime(s.scan_id);
  return (
    s.mode === w.mode &&
    (s.scan_org_id === null || (s.scan_org_id === s.org_id && s.scan_mode === s.mode)) &&
    time !== null &&
    time < w.cutoff
  );
};

/** The chosen scans a window may delete (no seal, or a signable one), with the seals they take along. */
export async function signableScans(
  ctx: ServiceContext,
  scanIds: readonly string[],
  w: SealWindow,
): Promise<{ ids: string[]; seals: SealRow[] }> {
  const seals = await sealsOf(ctx.env.DB, scanIds);
  const refused = new Set(seals.filter((s) => !signable(s, w)).map((s) => s.scan_id));
  return {
    ids: scanIds.filter((id) => !refused.has(id)),
    seals: seals.filter((s) => !refused.has(s.scan_id)),
  };
}

/**
 * The statements that let the signable seals go: per org, one purge signed over the window, the receipt and
 * the sequences, then the seals. They follow the scan delete in its batch. A seal can't be deleted without a
 * purge (trigger), so a seal missing without one is a deletion the audit reports. A sweep names its receipt;
 * the test window and the org purge have none (`needsReceipt: false`).
 */
export async function sealPurgeStmts(
  ctx: ServiceContext,
  seals: readonly SealRow[],
  w: SealWindow,
  receiptId: string,
  needsReceipt = true,
): Promise<D1PreparedStatement[]> {
  const groups = new Map<string, SealRow[]>();
  for (const s of seals)
    if (signable(s, w)) groups.set(s.org_id, [...(groups.get(s.org_id) ?? []), s]);
  const out: D1PreparedStatement[] = [];
  for (const [orgId, rows] of groups) {
    const seqs = rows.map((r) => r.seq);
    const body = { id: ctx.ids.id(), orgId, mode: w.mode, cutoff: w.cutoff, seqs, receiptId };
    out.push(
      ...purgeStmts(ctx.env.DB, {
        ...body,
        hashes: await Promise.all(
          rows.map((r) =>
            sealHash(ctx.env, {
              seq: r.seq,
              scanId: r.scan_id,
              proofMac: r.proof_mac,
              orgId: r.org_id,
              mode: r.mode,
            }),
          ),
        ),
        scanIds: rows.map((r) => r.scan_id),
        mac: await signPurge(ctx.env, body),
        needsReceipt,
      }),
    );
  }
  return out;
}

/** The sandbox window: deletes finished test scans older than the cutoff with a signed purge of their seals in each batch. */
export async function purgeTestScans(ctx: ServiceContext, before: number): Promise<number> {
  const w: SealWindow = { mode: 'test', cutoff: before };
  let total = 0;
  for (let i = 0; i < MAX_SLICES; i++) {
    const chosen = await testScanIdsBefore(ctx.env.DB, before, SLICE);
    const { ids, seals } = await signableScans(ctx, chosen, w);
    if (ids.length === 0) break;
    const stmts = await sealPurgeStmts(ctx, seals, w, `test-window:${ctx.ids.id()}`, false);
    await ctx.env.DB.batch([deleteScansByIdStmt(ctx.env.DB, ids), ...stmts]);
    total += ids.length;
    if (chosen.length < SLICE) break;
  }
  return total;
}

/** After the org purge deleted an org's scans: their seals go with one signed purge per mode and slice. */
export async function purgeOrgSeals(ctx: ServiceContext, orgId: string): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_SLICES; i++) {
    const seals = await goneSealsOfPurgedOrg(ctx.env.DB, orgId, SLICE);
    const cutoff = ctx.clock.now() + 1;
    const stmts: D1PreparedStatement[] = [];
    let signed = 0;
    for (const mode of ['live', 'test'] as const) {
      const w = { mode, cutoff };
      const of = seals.filter((s) => signable(s, w));
      signed += of.length;
      if (of.length > 0)
        stmts.push(...(await sealPurgeStmts(ctx, of, w, `org-purge:${orgId}`, false)));
    }
    if (signed === 0) break;
    await ctx.env.DB.batch(stmts);
    total += signed;
    if (seals.length < SLICE) break;
  }
  return total;
}
