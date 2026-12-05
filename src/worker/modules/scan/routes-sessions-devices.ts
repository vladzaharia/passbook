import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  CreateSessionDeviceSchema,
  isKioskCreate,
  KioskDeviceParamsSchema,
} from '../../../shared/contracts/scan-kiosk-admin.ts';
import {
  CreatedScanningDeviceSchema,
  CreateScanningDeviceSchema,
} from '../../../shared/contracts/scanning-sessions.ts';
import { currentUserId, modeOf } from '../../platform/auth.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { NotFoundError, RequestInvalid, UnauthenticatedError } from '../../platform/errors.ts';
import { ipPrefix } from '../../platform/ip.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { clientIp } from '../../platform/rate-limit.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { createKioskDevice } from '../kiosk/device-write.ts';
import { authOf, type C, tenantAuthorityOf } from '../passes/http.ts';
import { credentialOnce, withoutSecrets } from './credential-once.ts';
import { charged } from './key-credentials.ts';
import { forgetNfcReader } from './nfc-reader-forget.ts';
import { createScanningDevice } from './scanning-devices.ts';
import { assertWritable } from './scanning-session-fence.ts';
import { loadScanningSession } from './scanning-sessions.ts';
import { sessionAuthority } from './target-authority.ts';

type Router = ReturnType<typeof createRouter>;

/** The session and the caller's authority: a console session by membership, or an org-bound key. */
async function caller(c: C, id: string) {
  const ctx = serviceContext(c);
  const auth = authOf(c);
  if (auth.kind !== 'session' && auth.kind !== 'api_key') throw new UnauthenticatedError();
  const row = await loadScanningSession(ctx, id, modeOf(auth));
  if (auth.kind === 'api_key' && auth.orgId !== row.org_id)
    throw new NotFoundError('Scanning session not found.', 'SCANNING_SESSION_NOT_FOUND');
  const authority =
    auth.kind === 'api_key'
      ? await tenantAuthorityOf(ctx, auth, row.org_id, 'scanning:manage')
      : await sessionAuthority(ctx, auth, row.org_id, 'scanning:manage');
  assertWritable(row);
  const actorId = auth.kind === 'api_key' ? auth.keyId : currentUserId(c);
  return { ctx, auth, row, authority, actorId };
}

/** The route accepts the Kiosk or the Staff shape; the Staff rules run here, and a refusal is a 422. */
function validDevice(input: unknown) {
  const r = CreateScanningDeviceSchema.safeParse(input);
  if (!r.success) throw new RequestInvalid(r.error);
  return r.data;
}

/**
 * Add a device to a session: a console session, a `scanning:write` key (no code), or a live
 * `scanning:admin` key (the code, once). Registered before the session guard.
 */
export function registerSessionDevices(router: Router): void {
  router.use('/:id/devices', limitBody(64 * 1024));
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/{id}/devices',
      summary: 'Add a device to a scanning session',
      auth: {
        scope: ['scanning:admin', 'scanning:write'],
        capability: 'scanning:manage',
        feature: 'scanning.devices',
        stepUp: { maxAgeSec: STEP_UP_SECONDS },
      },
      params: IdParamSchema,
      body: CreateSessionDeviceSchema,
      response: CreatedScanningDeviceSchema,
      status: 201,
    },
    async (c) => {
      const { ctx, auth, row, authority, actorId } = await caller(c, c.req.valid('param').id);
      const input = c.req.valid('json');
      const origin = new URL(c.req.url).origin;
      const code = authority.kind === 'api_key' && authority.scope === 'scanning:admin';
      return credentialOnce<
        Awaited<ReturnType<typeof createScanningDevice | typeof createKioskDevice>>
      >(c, ctx, {
        orgId: row.org_id,
        body: input,
        status: 201,
        execute: (_settle, kept) =>
          charged(
            ctx,
            authority,
            code ? 1 : 0,
            (committed) =>
              isKioskCreate(input)
                ? createKioskDevice(
                    ctx,
                    actorId,
                    row.id,
                    input,
                    origin,
                    authority,
                    ipPrefix(clientIp(c)),
                    committed,
                  )
                : createScanningDevice(
                    ctx,
                    actorId,
                    modeOf(auth),
                    row.id,
                    validDevice(input),
                    origin,
                    authority,
                    undefined,
                    ipPrefix(clientIp(c)),
                    committed,
                  ),
            kept,
          ),
        redact: (v) => withoutSecrets(CreatedScanningDeviceSchema, v, ['pairing']),
      });
    },
  );
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/{id}/devices/{deviceId}/nfc-reader/forget',
      summary: 'Make a device forget its NFC reader',
      auth: { scope: 'scanning:write', capability: 'scanning:manage', feature: 'scanning.devices' },
      params: KioskDeviceParamsSchema,
      status: 204,
    },
    async (c) => {
      const { id, deviceId } = c.req.valid('param');
      const { ctx, row, authority, actorId } = await caller(c, id);
      await forgetNfcReader(ctx, actorId, row.id, deviceId, authority);
      return c.body(null, 204);
    },
  );
}
