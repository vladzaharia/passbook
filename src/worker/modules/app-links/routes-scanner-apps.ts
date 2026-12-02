import { ScannerAppListSchema } from '../../../shared/contracts/index.ts';
import { availableScannerApps } from '../../../shared/scanner-apps.ts';
import { requireHolderSession } from '../../platform/auth.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';

/** Where signed-in people (holders and staff) get the scanner app. The list lives in code, not in settings. */
export const scannerAppRoutes = createRouter();
guard(scannerAppRoutes, requireHolderSession);

register(
  scannerAppRoutes,
  'me',
  {
    method: 'get',
    path: '/',
    summary: 'Scanner app links',
    response: ScannerAppListSchema,
  },
  (c) => {
    const apps = availableScannerApps();
    return c.json({
      ios: apps.filter((a) => a.platform === 'ios'),
      android: apps.filter((a) => a.platform === 'android'),
    });
  },
);
