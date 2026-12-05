import { z } from 'zod';
import {
  DeviceTypeBulkSwitchResultSchema,
  DeviceTypeBulkSwitchSchema,
} from '../../../shared/contracts/scan-device-type-switch.ts';
import { toProblem } from '../../platform/errors.ts';
import { idempotentJson, principalOf } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { authOf } from '../passes/http.ts';
import { DeviceTypeBulkRefused, switchDeviceTypes } from './device-type-bulk.ts';
import { writer } from './routes-sessions-key.ts';

type Router = ReturnType<typeof createRouter>;

/** `POST /scanning-sessions/{id}/devices/type`: one type for many devices, all or nothing. */
export function registerDeviceTypeBulk(router: Router): void {
  register(
    router,
    'scanners',
    {
      method: 'post',
      path: '/{id}/devices/type',
      summary: 'Switch several devices to another type (Idempotency-Key)',
      auth: {
        scope: 'scanning:write',
        capability: 'scanning:manage',
        feature: 'scanning.devices',
        stepUp: { maxAgeSec: STEP_UP_SECONDS },
      },
      params: z.object({ id: z.string().min(1).max(64) }),
      body: DeviceTypeBulkSwitchSchema,
      response: DeviceTypeBulkSwitchResultSchema,
    },
    async (c) => {
      const w = await writer(c, c.req.valid('param').id);
      const body = c.req.valid('json');
      try {
        return await idempotentJson(
          c,
          w.ctx,
          {
            orgId: w.row.org_id,
            mode: w.mode,
            principal: principalOf(authOf(c)),
            body: { sessionId: w.row.id, ...body },
          },
          200,
          () => switchDeviceTypes(w.ctx, w.actorId, w.row.id, body, w.authority),
        );
      } catch (error) {
        if (!(error instanceof DeviceTypeBulkRefused)) throw error;
        const { headers: _headers, ...problem } = toProblem(error, c.get('requestId'));
        return c.json({ ...problem, devices: error.devices } as never, error.status as 422);
      }
    },
  );
}
