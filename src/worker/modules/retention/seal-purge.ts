import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteScansByIdStmt, testScanIdsBefore } from '../scan/repo-scans.ts';
import { signPurge } from '../scan/retention-seal.ts';
import { purgeStmts, type SealRow, sealsOf } from './repo-seal-purge.ts';

const TEST_SLICE = 1000;
const TEST_MAX_SLICES = 50;

/**
 * The statements that let the seals of the scans a delete removes go: per org and mode, one signed purge
 * naming their sequences, then the seals. They follow the scan delete in its batch. A seal can't be deleted
 * without a purge (trigger), so a seal missing without one is a deletion the audit reports. A sweep names its
 * receipt; the test-window delete has none (`needsReceipt: false`).
 */
export async function sealPurgeStmts(
  ctx: ServiceContext,
  scanIds: readonly string[],
  receiptId: string,
  needsReceipt = true,
): Promise<D1PreparedStatement[]> {
  const groups = new Map<string, SealRow[]>();
  for (const s of await sealsOf(ctx.env.DB, scanIds)) {
    const key = `${s.org_id}\u0000${s.mode}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out: D1PreparedStatement[] = [];
  for (const rows of groups.values()) {
    const first = rows[0];
    if (!first) continue;
    const seqs = rows.map((r) => r.seq);
    const mac = await signPurge(ctx.env, {
      orgId: first.org_id,
      mode: first.mode,
      seqs,
      receiptId,
    });
    out.push(
      ...purgeStmts(ctx.env.DB, {
        id: ctx.ids.id(),
        orgId: first.org_id,
        mode: first.mode,
        seqs,
        scanIds: rows.map((r) => r.scan_id),
        receiptId,
        mac,
        needsReceipt,
      }),
    );
  }
  return out;
}

/** The sandbox window: deletes finished test scans older than the cutoff with a signed purge of their seals in each batch. */
export async function purgeTestScans(ctx: ServiceContext, before: number): Promise<number> {
  let total = 0;
  for (let i = 0; i < TEST_MAX_SLICES; i++) {
    const ids = await testScanIdsBefore(ctx.env.DB, before, TEST_SLICE);
    if (ids.length === 0) break;
    const seals = await sealPurgeStmts(ctx, ids, `test-window:${ctx.ids.id()}`, false);
    await ctx.env.DB.batch([deleteScansByIdStmt(ctx.env.DB, ids), ...seals]);
    total += ids.length;
    if (ids.length < TEST_SLICE) break;
  }
  return total;
}
