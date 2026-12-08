import { SCANNER_TOKEN } from '../../platform/auth.ts';
import { grant } from '../../platform/authority.ts';
import { AppError } from '../../platform/errors.ts';
import { safeEqual, sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { audited } from './repo-admin-grant.ts';
import { credentialEpochOf, getScannerByPrefix } from './repo-device.ts';
import { addTokenClear } from './repo-scanners-pair.ts';

/** Clears the presented token when it is the scanner's current one. Always safe to call. */
export async function unpair(ctx: ServiceContext, token: string | undefined): Promise<void> {
  if (!token || !SCANNER_TOKEN.test(token)) return;
  const row = await getScannerByPrefix(ctx.env.DB, token.slice(4, 12));
  const hash = await sha256Hex(token);
  if (!row?.tokenHash || row.kind === 'terminal' || !(await safeEqual(hash, row.tokenHash))) return;
  const g = grant(ctx, {
    purpose: 'org_mode.scan.pairing.unpair',
    principal: { kind: 'scanner', scannerId: row.id, credentialEpoch: credentialEpochOf(row) },
    target: row.id,
  });
  addTokenClear(g, row.id, hash, ctx.clock.now());
  g.add(
    audited(g, ctx, {
      orgId: row.orgId,
      actorType: 'scanner',
      actorId: row.id,
      action: 'scanner.unpair',
      targetType: 'scanner',
      targetId: row.id,
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    // Always safe to call: an expired, revoked or re-paired scanner has nothing left to clear.
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    ctx.log.info('scan.unpair_refused', { scannerId: row.id, code: error.code });
  }
}
