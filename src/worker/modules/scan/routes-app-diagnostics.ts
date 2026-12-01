import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { ScanAppDiagnosticsSchema } from '../../../shared/contracts/scan-app-diagnostics.ts';
import { limitBody } from '../../platform/body-limit.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { recordAppDiagnostics } from './app-diagnostics.ts';
import { requireScanActor, scanActorOf } from './guard.ts';

/** Twenty reports of codes only fit well under this. */
export const DIAGNOSTICS_BODY_BYTES = 16 * 1024;

const AcceptedSchema = z.object({
  ids: z.array(z.string()).describe('Report ids to acknowledge.'),
});

/** Before the guards, which read the body. */
export function limitDiagnosticsBody(router: OpenAPIHono<AppBindings>): void {
  router.use('/device/diagnostics', limitBody(DIAGNOSTICS_BODY_BYTES));
}

/**
 * `POST /scan/device/diagnostics`: the page forwards the native shell's crash reports on the
 * device credential. Every device kind may report; the guard counts it against the device's limit.
 */
export function registerScanAppDiagnosticsRoute(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use(
    '/device/diagnostics',
    requireScanActor({
      capability: 'passes:operate',
      staffOptional: true,
      screens: true,
      help: true,
      keepIdle: true,
    }),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/device/diagnostics',
      summary: 'Report app crashes',
      body: ScanAppDiagnosticsSchema,
      response: AcceptedSchema,
    },
    async (c) =>
      c.json(await recordAppDiagnostics(serviceContext(c), scanActorOf(c), c.req.valid('json'))),
  );
}
