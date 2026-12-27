import { ScanOutcomeSchema } from '../../../shared/contracts/scan.ts';
import {
  PresentationIntentRequestSchema,
  PresentationIntentSchema,
  PresentationOperationSchema,
  PresentationReceiptSchema,
  PresentationRedeemSchema,
  PresentationReferenceSchema,
  PresentationRequestSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import { SharedPresentationSchema } from '../../../shared/contracts/shared-sun-presentation.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { sharedByReference } from '../carriers/repo-verdicts.ts';
import { act } from './act.ts';
import { scanActorOf } from './guard.ts';
import { presentationChanged, reservationOf } from './presentation-proof.ts';
import {
  authenticateIntent,
  cancelPresentation,
  issueIntent,
  presentationStatus,
  reservePresentation,
} from './presentations.ts';

export function registerPresentationRoutes(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/presentations/shared',
      summary: 'Verify a sealed Test presentation at the private issuer',
      body: SharedPresentationSchema,
      response: PresentationReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const ctx = serviceContext(c),
        actor = scanActorOf(c),
        input = c.req.valid('json');
      const verifier = ctx.env.CARRIER_VERIFIER;
      if (!verifier) throw presentationChanged();
      const device = await authenticateIntent(ctx, actor, input.intent);
      const result = await verifier.reserve({ orgId: actor.orgId, ...device, input });
      return c.json(PresentationReceiptSchema.parse(result));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/presentations/intent',
      summary: 'Authorize a protected credential read',
      body: PresentationIntentRequestSchema,
      response: PresentationIntentSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await issueIntent(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/presentations',
      summary: 'Reserve one verified secure presentation',
      body: PresentationRequestSchema,
      response: PresentationReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await reservePresentation(serviceContext(c), scanActorOf(c), c.req.valid('json')),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/presentations/status',
      summary: 'Recover a protected presentation by operation key',
      body: PresentationOperationSchema,
      response: PresentationReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await presentationStatus(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('json').idempotencyKey,
        ),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/presentations/cancel',
      summary: 'Cancel an unused presentation',
      body: PresentationReferenceSchema,
      response: PresentationReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await cancelPresentation(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('json').presentation,
        ),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/presentations/redeem',
      summary: 'Use the reviewed presentation for its original admission',
      body: PresentationRedeemSchema,
      response: ScanOutcomeSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const ctx = serviceContext(c),
        actor = scanActorOf(c),
        input = c.req.valid('json');
      const digest = await sha256Hex(input.presentation);
      const proof =
        (await reservationOf(ctx, actor, digest, true)) ??
        (await sharedByReference(ctx, actor, digest));
      if (!proof || proof.operationKey !== input.idempotencyKey || proof.state === 'cancelled')
        throw presentationChanged();
      const result = await act(ctx, actor, {
        ...input,
        clientTs: ctx.clock.now(),
        actionId: proof.actionId,
        input: { passId: proof.passId, method: 'nfc' },
      });
      return c.json(result.outcome);
    },
  );
}
