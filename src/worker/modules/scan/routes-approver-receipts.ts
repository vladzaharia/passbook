import type { OpenAPIHono } from '@hono/zod-openapi';
import { z } from 'zod';
import { OkSchema } from '../../../shared/contracts/index.ts';
import {
  ScanApprovalReceiptsSchema,
  ScanDeviceNotMeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { deviceNotMe, listApproverReceipts } from './approver-receipts.ts';
import { requireScanActor, scanActorOf } from './guard.ts';

const IdParam = z.object({ id: z.string().min(1).max(64) });

export function registerScanApproverReceiptRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  const guard = requireScanActor({ capability: 'passes:operate' });
  scanRoutes.use('/approvals/receipts', guard);
  scanRoutes.use('/approvals/:id/not-me', guard);

  register(
    scanRoutes,
    'scan',
    {
      method: 'get',
      path: '/approvals/receipts',
      summary: 'The approvals my badge gave in the last 24 hours',
      response: ScanApprovalReceiptsSchema,
      codes: ['KIOSK_NOT_ALLOWED', 'HELP_RESPONDER_DEVICE', 'STAFF_NOT_BOUND'],
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(await listApproverReceipts(serviceContext(c), scanActorOf(c)));
    },
  );

  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/approvals/{id}/not-me',
      summary: 'Say an approval made with my badge was not me',
      params: IdParam,
      body: ScanDeviceNotMeSchema,
      response: OkSchema,
      codes: [
        'KIOSK_NOT_ALLOWED',
        'HELP_RESPONDER_DEVICE',
        'STAFF_NOT_BOUND',
        'BADGE_PIN_NOT_SET',
        'PIN_INVALID',
        'PIN_LOCKED',
      ],
    },
    async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(
        await deviceNotMe(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
}
