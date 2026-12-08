import type { Grant } from '../../platform/authority.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { keyedTagCount } from '../nfc/repo-keying.ts';
import { audited } from './repo-admin-grant.ts';
import { addScannerRevoke } from './repo-scanner-state.ts';
import { type ConsoleScannerRow, getConsoleScanner } from './repo-scanners.ts';
import type { PairTarget } from './repo-scanners-pair.ts';
import { addAdminDeviceRelease } from './repo-scanning-devices.ts';
import { setupMeta } from './repo-setups.ts';

/**
 * The device a code may replace: any paired-or-unpaired device or display of the same org and mode
 * that is not revoked and not a console session. An unpaired kiosk is revoked with reason `unpaired`,
 * so it is refused here; an admin-revoked one (`removed`) stays locked until a Restore and a re-pair
 * of that device. Anything else is the same 404 as a missing id, so another org's or mode's ids are not probed.
 */
export async function replaceable(
  ctx: ServiceContext,
  scanner: ConsoleScannerRow,
  id: string,
): Promise<ConsoleScannerRow> {
  const old = id === scanner.id ? null : await getConsoleScanner(ctx.env.DB, id, scanner.mode);
  if (!old || old.orgId !== scanner.orgId || old.kind === 'terminal' || old.revokedAt !== null)
    throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  if ((await setupMeta(ctx.env.DB, old.orgId, old.id))?.admin_session)
    throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  return old;
}

/** The redemption fails when the old device left its mode, was revoked, re-paired or restored since the mint. */
export const replacementChecks = (hit: PairTarget) =>
  hit.replacesId
    ? [
        rowIs('scanners', hit.replacesId, {
          credential_epoch: hit.replacesEpoch ?? -1,
          revoked_at: null,
        }),
      ]
    : [];

/** One batch with the redemption: the old device is revoked only while still live, so it is replaced once. The audit counts the tags it keyed. */
export async function addReplacement(
  g: Grant,
  ctx: ServiceContext,
  hit: PairTarget,
  ip: string | null,
): Promise<void> {
  if (!hit.replacesId) return;
  const keyedTags = await keyedTagCount(ctx.env.DB, hit.orgId, hit.mode, hit.replacesId);
  addScannerRevoke(g, hit.replacesId, ctx.clock.now(), 'removed');
  addAdminDeviceRelease(g, hit.replacesId);
  g.add(
    audited(g, ctx, {
      orgId: hit.orgId,
      actorType: 'scanner',
      actorId: hit.id,
      action: 'scanner.replaced',
      targetType: 'scanner',
      targetId: hit.replacesId,
      detail: {
        replaces: hit.replacesId,
        replacedBy: hit.id,
        mintedBy: hit.pairCreatedBy,
        keyedTags,
      },
      ipPrefix: ip,
    }),
  );
}
