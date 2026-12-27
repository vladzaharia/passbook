import {
  ProfilePreflightResultSchema,
  ProfilePreflightSchema,
} from '../../../shared/contracts/scan-profile-checks.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { scanActorOf } from './guard.ts';
import { profilePreflight } from './profile-checks.ts';

export function registerProfileCheckRoutes(routes: ReturnType<typeof createRouter>) {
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
}
