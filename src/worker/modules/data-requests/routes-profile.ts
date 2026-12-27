import {
  ProfileExportSchema,
  ProfilePrivacyChangeSchema,
  ProfilePrivacySchema,
} from '../../../shared/contracts/profile-privacy.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';
import { exportProfile, profilePrivacy, updateProfilePrivacy } from './service-profile.ts';

export function registerProfilePrivacy(router: ReturnType<typeof createRouter>) {
  register(
    router,
    'me',
    {
      method: 'get',
      path: '/profile',
      auth: PROFILE_WRITE,
      summary: 'Read the current privacy state of my personal profile',
      response: ProfilePrivacySchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(await profilePrivacy(serviceContext(c), profileSession(c)));
    },
  );
  register(
    router,
    'me',
    {
      method: 'get',
      path: '/profile/export',
      auth: PROFILE_WRITE,
      summary: 'Download my personal details and current sharing history',
      response: ProfileExportSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      c.header('content-disposition', 'attachment; filename="profile.json"');
      return c.json(await exportProfile(serviceContext(c), profileSession(c)));
    },
  );
  register(
    router,
    'me',
    {
      method: 'post',
      path: '/profile',
      auth: PROFILE_WRITE,
      summary: 'Suspend or erase my personal profile',
      body: ProfilePrivacyChangeSchema,
      response: ProfilePrivacySchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await updateProfilePrivacy(
          serviceContext(c),
          profileSession(c),
          c.req.valid('json'),
          c.req.header('if-match'),
        ),
      );
    },
  );
}
