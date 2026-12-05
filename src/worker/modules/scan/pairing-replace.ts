import type { Grant } from '../../platform/authority.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { audited } from './repo-admin-grant.ts';
import { addScannerRevoke } from './repo-scanner-state.ts';
import { type ConsoleScannerRow, getConsoleScanner } from './repo-scanners.ts';
import type { PairTarget } from './repo-scanners-pair.ts';

/**
 * The device a code may replace: any paired-or-unpaired device or display of the same org and mode
 * that is not revoked (a locked device that lost its credential is unpaired, not revoked). Anything
 * else is the same 404 as a missing id, so another org's or mode's ids are not probed.
 */
export async function replaceable(
  ctx: ServiceContext,
  scanner: ConsoleScannerRow,
  id: string,
): Promise<ConsoleScannerRow> {
  const old = id === scanner.id ? null : await getConsoleScanner(ctx.env.DB, id, scanner.mode);
  if (!old || old.orgId !== scanner.orgId || old.kind === 'terminal' || old.revokedAt !== null)
    throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  return old;
}

/** One batch with the redemption: the old device is revoked only while still live, so it is replaced once. */
export function addReplacement(
  g: Grant,
  ctx: ServiceContext,
  hit: PairTarget,
  ip: string | null,
): void {
  if (!hit.replacesId) return;
  addScannerRevoke(g, hit.replacesId, ctx.clock.now(), 'removed');
  g.add(
    audited(g, ctx, {
      orgId: hit.orgId,
      actorType: 'scanner',
      actorId: hit.id,
      action: 'scanner.replaced',
      targetType: 'scanner',
      targetId: hit.replacesId,
      detail: { replaces: hit.replacesId, replacedBy: hit.id, mintedBy: hit.pairCreatedBy },
      ipPrefix: ip,
    }),
  );
}
