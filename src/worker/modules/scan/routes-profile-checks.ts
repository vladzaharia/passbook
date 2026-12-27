import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  CustomerReviewCommandSchema,
  CustomerReviewResultSchema,
} from '../../../shared/contracts/profile-customer.ts';
import {
  ProfileOutcomeResultSchema,
  ProfileOutcomeSchema,
  ProfilePreflightResultSchema,
  ProfilePreflightSchema,
} from '../../../shared/contracts/scan-profile-checks.ts';
import {
  StaffProfileViewSchema,
  ViewProfileSchema,
} from '../../../shared/contracts/scan-profile-view.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from './guard.ts';
import { profilePreflight } from './profile-checks.ts';
import { customerReview } from './profile-customer.ts';
import { recordProfileOutcome } from './profile-outcome.ts';
import { viewProfile } from './profile-view.ts';
import { registerProfileReferralRoutes } from './routes-profile-referral.ts';

export function registerProfileCheckRoutes(routes: ReturnType<typeof createRouter>) {
  registerProfileReferralRoutes(routes);
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-checks/{id}/customer',
      params: IdParamSchema,
      body: CustomerReviewCommandSchema,
      response: CustomerReviewResultSchema,
      summary: 'Stop a visit review or request a private confirmation',
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await customerReview(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-checks/{id}/view',
      params: IdParamSchema,
      body: ViewProfileSchema,
      response: StaffProfileViewSchema,
      summary: 'Open the approved staff view for a presentation',
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await viewProfile(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-checks',
      summary: 'Prepare a private check before admission',
      body: ProfilePreflightSchema,
      response: ProfilePreflightResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await profilePreflight(serviceContext(c), scanActorOf(c), c.req.valid('json')));
    },
  );
  register(
    routes,
    'scan',
    {
      method: 'post',
      path: '/profile-checks/{id}/outcome',
      params: IdParamSchema,
      body: ProfileOutcomeSchema,
      response: ProfileOutcomeResultSchema,
      summary: 'Confirm a viewed profile check',
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await recordProfileOutcome(
          serviceContext(c),
          scanActorOf(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
}
