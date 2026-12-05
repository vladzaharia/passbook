import { KioskStatusSchema } from '../../../shared/contracts/scan-kiosk.ts';
import {
  KioskDeviceParamsSchema,
  KioskPinLockSchema,
  KioskPresetListSchema,
} from '../../../shared/contracts/scan-kiosk-admin.ts';
import { ScanDevicePauseSchema } from '../../../shared/contracts/scan-session.ts';
import { currentUserId, modeOf } from '../../platform/auth.ts';
import { NotFoundError, UnauthenticatedError } from '../../platform/errors.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authOf, type C, tenantAuthorityOf } from '../passes/http.ts';
import { assertWritable } from '../scan/scanning-session-fence.ts';
import { loadScanningSession } from '../scan/scanning-sessions.ts';
import { sessionAuthority } from '../scan/target-authority.ts';
import { kioskOf, reloadKiosk, setKioskPaused } from './control.ts';
import { clearKioskPinLock } from './pin-lock.ts';
import { KIOSK_PRESETS } from './presets.ts';
import { kioskStatus } from './status.ts';

type Router = ReturnType<typeof createRouter>;

const GATE = { key: 'scanning.selfCheckIn', testWaived: true } as const;
const READ = { scope: 'scan-setup:read', feature: GATE } as const;
const WRITE = { scope: 'scanning:write', capability: 'scanning:manage', feature: GATE } as const;

/** A session by membership, or an org-bound key; a session of another org or mode is not found. */
async function caller(c: C, id: string, capability: 'scanning:read' | 'scanning:manage') {
  const ctx = serviceContext(c);
  const auth = authOf(c);
  if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new UnauthenticatedError();
  const row = await loadScanningSession(ctx, id, modeOf(auth));
  if (auth.kind === 'api_key') {
    if (auth.orgId !== row.org_id)
      throw new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
    const authority = await tenantAuthorityOf(ctx, auth, row.org_id, capability);
    if (capability === 'scanning:manage') assertWritable(row);
    return { ctx, row, actorId: auth.keyId, authority };
  }
  const authority = await sessionAuthority(ctx, auth, row.org_id, capability);
  if (capability === 'scanning:manage') assertWritable(row);
  return { ctx, row, actorId: currentUserId(c), authority };
}

const control = (action: 'pause' | 'resume' | 'reload') => ({
  method: 'post' as const,
  path: `/{id}/devices/{deviceId}/${action}`,
  summary: `${action[0]?.toUpperCase()}${action.slice(1)} a kiosk`,
  // Pausing needs no plan: an admin can always stop a kiosk.
  auth: action === 'pause' ? { scope: WRITE.scope, capability: WRITE.capability } : WRITE,
  params: KioskDeviceParamsSchema,
  response: ScanDevicePauseSchema,
});

/** Kiosk controls and the live mirror under a session. Registered before the session guard. */
export function registerKioskAdmin(router: Router): void {
  for (const action of ['pause', 'resume'] as const)
    register(router, 'scanners', control(action), async (c) => {
      const { id, deviceId } = c.req.valid('param');
      const w = await caller(c, id, 'scanning:manage');
      return c.json(
        await setKioskPaused(w.ctx, w.actorId, w.row.id, deviceId, action === 'pause', w.authority),
      );
    });
  register(router, 'scanners', control('reload'), async (c) => {
    const { id, deviceId } = c.req.valid('param');
    const w = await caller(c, id, 'scanning:manage');
    return c.json(await reloadKiosk(w.ctx, w.actorId, w.row.id, deviceId, w.authority));
  });
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/{id}/devices/{deviceId}/clear-pin-lock',
      summary: 'Clear a kiosk’s PIN lock',
      // Like pausing, it needs no plan: a locked kiosk is always the admin's to free.
      auth: { scope: WRITE.scope, capability: WRITE.capability },
      params: KioskDeviceParamsSchema,
      response: KioskPinLockSchema,
    },
    async (c) => {
      const { id, deviceId } = c.req.valid('param');
      const w = await caller(c, id, 'scanning:manage');
      return c.json(await clearKioskPinLock(w.ctx, w.actorId, w.row.id, deviceId, w.authority));
    },
  );
  register(
    router,
    'scanners',
    {
      method: 'get',
      path: '/{id}/devices/{deviceId}/kiosk-status',
      summary: 'A kiosk’s live state and today’s counts',
      auth: { ...READ, capability: 'scanning:read' },
      params: KioskDeviceParamsSchema,
      response: KioskStatusSchema,
    },
    async (c) => {
      const { id, deviceId } = c.req.valid('param');
      const w = await caller(c, id, 'scanning:read');
      await kioskOf(w.ctx, w.row.id, deviceId);
      return c.json(await kioskStatus(w.ctx, w.row, deviceId));
    },
  );
}

/** `/api/v1/kiosk-presets`: the nine starting points of the kiosk wizard. */
export const kioskPresetsRoutes = createRouter();
register(
  kioskPresetsRoutes,
  'scanners',
  {
    method: 'get',
    path: '/',
    summary: 'Kiosk presets',
    auth: { scope: 'scan-setup:read' },
    response: KioskPresetListSchema,
  },
  (c) => c.json({ items: [...KIOSK_PRESETS] }),
);
