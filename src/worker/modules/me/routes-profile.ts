import { PageQuerySchema } from '../../../shared/contracts/common.ts';
import {
  EditProfileSchema,
  MyProfileSchema,
  ProfileActivityListSchema,
  ProfileHistoryQuerySchema,
  ProfileHistorySchema,
  SavedProfileSchema,
} from '../../../shared/contracts/person-profile.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { idempotencyKeyHeader } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { PROFILE_READ, PROFILE_WRITE, profileSession } from '../people/profile-session.ts';
import { myNameHistory, myProfile, myProfileActivity, saveProfile } from '../people/service.ts';
import { registerProfileDecisions } from './routes-profile-decisions.ts';
import { registerPrivateDeskRoutes } from './routes-profile-desk.ts';

export const profileRoutes = createRouter();
profileRoutes.use('/', limitBody(8 * 1024));
register(
  profileRoutes,
  'me',
  {
    method: 'get',
    path: '/',
    summary: 'My private personal details',
    auth: { human: true, signIn: 'any', orgSso: false },
    response: MyProfileSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const session = c.var.auth;
    if (
      session?.kind === 'session' &&
      session.amr === 'magic_link' &&
      session.client === 'web' &&
      !session.scopeOrg &&
      !session.via &&
      !session.workbench
    ) {
      return c.json({ state: 'setup', signInUrl: '/auth/oidc/start?next=/account' } as const);
    }
    const view = await myProfile(serviceContext(c), profileSession(c));
    c.header('ETag', view.etag);
    return c.json(view);
  },
);
register(
  profileRoutes,
  'me',
  {
    method: 'patch',
    path: '/',
    summary: 'Edit my personal details with If-Match and Idempotency-Key',
    auth: PROFILE_WRITE,
    body: EditProfileSchema,
    response: SavedProfileSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const saved = await saveProfile(serviceContext(c), profileSession(c), {
      body: c.req.valid('json'),
      ifMatch: c.req.header('if-match'),
      key: idempotencyKeyHeader(c.req.header('idempotency-key')),
    });
    c.header('ETag', saved.etag);
    return c.json(saved);
  },
);
register(
  profileRoutes,
  'me',
  {
    method: 'get',
    path: '/activity',
    summary: 'My personal detail changes',
    auth: PROFILE_READ,
    query: PageQuerySchema,
    response: ProfileActivityListSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      await myProfileActivity(serviceContext(c), profileSession(c), c.req.valid('query')),
    );
  },
);
register(
  profileRoutes,
  'me',
  {
    method: 'get',
    path: '/history',
    summary: 'My recent name history',
    auth: PROFILE_WRITE,
    query: ProfileHistoryQuerySchema,
    response: ProfileHistorySchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      await myNameHistory(serviceContext(c), profileSession(c), c.req.valid('query').field),
    );
  },
);

registerProfileDecisions(profileRoutes);
registerPrivateDeskRoutes(profileRoutes);
