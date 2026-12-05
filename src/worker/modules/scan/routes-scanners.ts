import {
  IdParamSchema,
  ScannerListQuerySchema,
  ScannerListSchema,
  ScannerSamplePassSchema,
  ScannerSchema,
} from '../../../shared/contracts/index.ts';
import { ScanReachPinSchema } from '../../../shared/contracts/scan-help.ts';
import { ScanDeviceSignOutSchema } from '../../../shared/contracts/scan-session.ts';
import { currentUserId, modeOf } from '../../platform/auth.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { appSessionScope } from '../../platform/errors-denial.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { clientIp } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { authOf, requireTenantSession } from '../passes/http.ts';
import { signOutScanner } from './device-sign-out.ts';
import { pairHere } from './pairing-token.ts';
import { setScannerCookie } from './routes-pair.ts';
import {
  RestoreQuerySchema,
  registerScannerCredentials,
  restoreOf,
} from './routes-scanners-credentials.ts';
import { registerScannerWrites } from './routes-scanners-key.ts';
import { createSamplePass } from './sample-pass.ts';
import { listScanners, loadScanner, scannerView } from './scanner-views.ts';
import { readableScanningPage, scopedScanningView } from './scanning-workspace.ts';
import { scannerAuthority } from './target-authority.ts';

/** Console scanners: /api/v1/scanners. Mode comes from the console's header, never the body. */
export const scannersRoutes = createRouter();
/** Edit and revoke take a console session or a `scanning:write` key, so they register before the session guard. */
registerScannerWrites(scannersRoutes);
registerScannerCredentials(scannersRoutes);
guard(scannersRoutes, requireTenantSession);
scannersRoutes.use('*', limitBody(64 * 1024));

const TAG = 'scanners';
const _originOf = (url: string) => new URL(url).origin;

register(
  scannersRoutes,
  TAG,
  {
    method: 'get',
    path: '/',
    summary: 'List scanners',
    query: ScannerListQuerySchema,
    response: ScannerListSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const mode = modeOf(c.var.auth);
    return c.json(
      await readableScanningPage(ctx, authOf(c), c.req.valid('query'), (query, authority) =>
        listScanners(ctx, mode, query, authority),
      ),
    );
  },
);
register(
  scannersRoutes,
  TAG,
  {
    method: 'get',
    path: '/{id}',
    summary: 'Get a scanner',
    params: IdParamSchema,
    response: ScannerSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const row = await loadScanner(ctx, c.req.valid('param').id, modeOf(c.var.auth));
    await scannerAuthority(ctx, authOf(c), row.orgId, 'scanning:read');
    return c.json(scopedScanningView(await scannerView(ctx, row.id), row.orgId));
  },
);
register(
  scannersRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/pair-here',
    summary: 'Make this browser the scanner',
    auth: { human: true, requestMode: true, stepUp: { maxAgeSec: STEP_UP_SECONDS } },
    params: IdParamSchema,
    query: RestoreQuerySchema,
    response: ScannerSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    // Restoring a revoked scanner revives a credential: web console only.
    if (ctx.client === 'app' && restoreOf(c.req.valid('query'))) throw appSessionScope();
    const row = await loadScanner(ctx, c.req.valid('param').id, modeOf(c.var.auth));
    const authority = await scannerAuthority(ctx, authOf(c), row.orgId, 'scanning:manage');
    const issued = await pairHere(
      ctx,
      currentUserId(c),
      row,
      c.req.header('user-agent'),
      authority,
      restoreOf(c.req.valid('query')),
      ipPrefix(clientIp(c)),
    );
    const view = scopedScanningView(await scannerView(ctx, row.id), row.orgId);
    setScannerCookie(c, issued.token);
    return c.json(view);
  },
);
register(
  scannersRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/sample-pass',
    summary: 'A test pass for a test scanner',
    params: IdParamSchema,
    status: 201,
    response: ScannerSamplePassSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const row = await loadScanner(ctx, c.req.valid('param').id);
    const auth = { ...authOf(c), mode: 'test' as const };
    const authority = await scannerAuthority(ctx, auth, row.orgId, 'scanning:manage');
    const passAuthority = await scannerAuthority(ctx, auth, row.orgId, 'passes:operate');
    return c.json(
      await createSamplePass(ctx, currentUserId(c), row.id, authority, passAuthority),
      201,
    );
  },
);
register(
  scannersRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/sign-out',
    summary: 'Sign out the person on a device',
    params: IdParamSchema,
    body: ScanReachPinSchema,
    response: ScanDeviceSignOutSchema,
  },
  async (c) => {
    const ctx = serviceContext(c);
    const row = await loadScanner(ctx, c.req.valid('param').id, modeOf(c.var.auth));
    const authority = await scannerAuthority(ctx, authOf(c), row.orgId, 'scanning:manage');
    return c.json(
      await signOutScanner(
        ctx,
        currentUserId(c),
        'An admin',
        row.id,
        authority,
        row.orgId,
        row.mode,
      ),
    );
  },
);
