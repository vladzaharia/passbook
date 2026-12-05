import type { Context } from 'hono';
import { screenNetworkOf } from '../../../shared/contracts/scan-screen-network.ts';
import type { ScannerAuth } from '../../platform/auth.ts';
import type { AppBindings } from '../../platform/context.ts';
import { reportDenied } from '../../platform/denied.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { ipAllowed } from '../../platform/ip-allow.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { markNetworkRefusal } from '../kiosk/network-refusal.ts';
import type { ScannerRow } from './repo-device.ts';

/**
 * Every request from a customer or monitor screen: the optional network lock (`settings.network`). An empty
 * list allows any network. A refusal is tagged so the hourly `network_refused` event fires.
 */
export function screenGate(
  c: Context<AppBindings>,
  ctx: ServiceContext,
  auth: ScannerAuth,
  row: ScannerRow,
): void {
  const network = screenNetworkOf(row.settings);
  if (network === null) {
    ctx.log.error('scan.screen.settings_invalid', {
      code: 'SCREEN_SETTINGS_INVALID',
      orgId: row.orgId,
    });
    reportDenied(c, 'FORBIDDEN', auth);
    throw new ForbiddenError('This screen is not set up.', 'SCREEN_NETWORK');
  }
  if (network.cidrs.length === 0 || ipAllowed(c.req.header('cf-connecting-ip'), network.cidrs))
    return;
  ctx.log.warn('scan.screen.network_denied', {
    code: 'SCREEN_NETWORK',
    orgId: row.orgId,
    scannerId: row.id,
  });
  reportDenied(c, 'FORBIDDEN', auth);
  throw markNetworkRefusal(
    new ForbiddenError('This screen cannot be used from this network.', 'SCREEN_NETWORK'),
    { scannerId: row.id, orgId: row.orgId, mode: row.mode },
  );
}
