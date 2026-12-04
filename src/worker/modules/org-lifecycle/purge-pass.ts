import type { ServiceContext } from '../../platform/service-context.ts';
import { deliverPush } from '../delivery/push.ts';
import { removePass } from '../passes/remove.ts';
import type { Pass } from '../passes/repo-map.ts';
import { deleteObjects, deletePassRows } from '../passes/repo-ops-retention.ts';
import { pendingPushId } from '../passes/repo-read-pass.ts';
import { dropPrintPdfs } from '../prints/pdf-drop.ts';
import { prepareScanRetentionDelete } from '../scan/scan-retention-proof.ts';

const SYSTEM = { type: 'system', id: null } as const;

/**
 * Voids one pass the way a removal does (a last voided, expired version) and pushes it, so devices fetch it.
 * The org purge and a holder's erasure share it; neither waits here, the caller decides how long devices get.
 */
export async function voidOne(
  ctx: ServiceContext,
  pass: { id: string },
  /** The org is closed (a purge); a live org's pass takes no flag. */
  closedOk?: true,
): Promise<void> {
  await removePass(ctx, SYSTEM, pass.id, {}, null, undefined, undefined, closedOk);
  const pushId = await pendingPushId(ctx.env.DB, pass.id);
  if (pushId) await deliverPush(ctx, pushId);
}

/**
 * Removes one pass's rows, files and print PDFs once Wallet providers no longer hold it. `extraKeys` are
 * files the rows name that the delete does not collect. Returns the files removed, or null when the pass stays
 * (a hold, a pending transfer, a provider still retiring, a change since it was read).
 */
export async function deleteOne(
  ctx: ServiceContext,
  pass: Pass,
  keyset: string,
  extraKeys: string[] = [],
): Promise<number | null> {
  const retention = await prepareScanRetentionDelete(ctx.env, pass);
  const removed = await deletePassRows(ctx.env.DB, pass, retention, keyset);
  if (!removed.deleted) return null;
  const keys = [...new Set([...removed.objectKeys, ...extraKeys])];
  await deleteObjects(ctx.env.BUCKET, keys);
  await dropPrintPdfs(ctx, pass);
  return keys.length;
}
