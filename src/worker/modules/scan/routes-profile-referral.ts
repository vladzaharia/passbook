import { IdParamSchema } from '../../../shared/contracts/common.ts';
import { ScanHelpRaiseResponseSchema } from '../../../shared/contracts/scan-help.ts';
import {
  ProfileReferralCancelledSchema,
  ProfileReferralCancelSchema,
  ProfileReferralExchangeSchema,
  ProfileReferralMintResultSchema,
  ProfileReferralMintSchema,
} from '../../../shared/contracts/scan-profile-referral.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from './guard.ts';
import {
  cancelProfileReferral,
  exchangeProfileReferral,
  prepareProfileReferral,
} from './profile-referral.ts';

export function registerProfileReferralRoutes(routes: ReturnType<typeof createRouter>) {
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-checks/{id}/referral',
      summary: 'Prepare a private help referral',
      params: IdParamSchema,
      body: ProfileReferralMintSchema,
      response: ProfileReferralMintResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await prepareProfileReferral(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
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
      path: '/profile-referrals/exchange',
      summary: 'Request neutral assistance',
      body: ProfileReferralExchangeSchema,
      response: ScanHelpRaiseResponseSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const body = c.req.valid('json');
      return c.json(
        await exchangeProfileReferral(
          serviceContext(c),
          scanActorOf(c),
          body.dispatchRef,
          body.idempotencyKey,
        ),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-referrals/cancel',
      summary: 'Cancel a private help referral',
      body: ProfileReferralCancelSchema,
      response: ProfileReferralCancelledSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await cancelProfileReferral(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('json').dispatchRef,
        ),
      );
    },
  );
}
