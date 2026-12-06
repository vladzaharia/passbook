import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  ScreenActDoneSchema,
  ScreenActGrantSchema,
  ScreenActPinSchema,
  ScreenActReadSchema,
  ScreenActRedeemSchema,
} from '../../../shared/contracts/scan-screen-act.ts';
import type { AppBindings } from '../../platform/context.ts';
import { register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { requireScanActor, scanActorOf } from './guard.ts';
import { pinForAct, readForAct, redeemForAct } from './screen-act.ts';

const CODES = ['BADGE_NOT_ACCEPTED', 'BADGE_CHALLENGE_INVALID', 'SCREEN_ACT_NOT_ALLOWED'] as const;

/**
 * One staff act on a customer screen (pause, sound or reload), by badge and then the personal PIN where
 * the level asks for it. Each grant is for one act on one device and is spent when the act is done.
 * No staff session is bound, and these routes never reach a scan, lookup, approval or console route.
 */
export function registerScanScreenActRoutes(scanRoutes: OpenAPIHono<AppBindings>): void {
  scanRoutes.use(
    '/screen/act',
    requireScanActor({ capability: 'passes:operate', staffOptional: true, screens: true }),
  );
  scanRoutes.use(
    '/screen/act/*',
    requireScanActor({ capability: 'passes:operate', staffOptional: true, screens: true }),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/screen/act/read',
      summary: 'Screen: a staff badge read for one act',
      body: ScreenActReadSchema,
      response: ScreenActGrantSchema,
      codes: [...CODES, 'RATE_LIMITED', 'KIOSK_PIN_LOCKED'],
    },
    async (c) => c.json(await readForAct(serviceContext(c), scanActorOf(c), c.req.valid('json'))),
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/screen/act/pin',
      summary: 'Screen: the personal PIN of a badge read that asked for it',
      body: ScreenActPinSchema.extend({ act: ScreenActRedeemSchema.shape.act }),
      response: ScreenActGrantSchema,
      codes: [...CODES, 'PIN_INVALID', 'PIN_LOCKED', 'KIOSK_PIN_LOCKED'],
    },
    async (c) => {
      const { act, ...body } = c.req.valid('json');
      return c.json(await pinForAct(serviceContext(c), scanActorOf(c), act, body));
    },
  );
  register(
    scanRoutes,
    'scan',
    {
      method: 'post',
      path: '/screen/act',
      summary: 'Screen: do the one act the grant was made for',
      body: ScreenActRedeemSchema,
      response: ScreenActDoneSchema,
      codes: [...CODES],
    },
    async (c) => c.json(await redeemForAct(serviceContext(c), scanActorOf(c), c.req.valid('json'))),
  );
}
