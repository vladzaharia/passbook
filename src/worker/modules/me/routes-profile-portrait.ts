import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  PORTRAIT_BYTES,
  PortraitHistorySchema,
  PortraitLeaseSchema,
  PortraitUploadSchema,
} from '../../../shared/contracts/person-portraits.ts';
import { SavedProfileSchema } from '../../../shared/contracts/person-profile.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import {
  beginPortrait,
  portraitHistory,
  readPortrait,
  removePortrait,
  uploadPortrait,
} from '../people/media.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';

export const portraitRoutes = createRouter({ bodyLimit: false });
portraitRoutes.use('/photos/:id', limitBody(PORTRAIT_BYTES + 1024));
portraitRoutes.use('/photos', limitBody(1024));
portraitRoutes.use('/photo', limitBody(1024));

register(
  portraitRoutes,
  'me',
  {
    method: 'get',
    path: '/photos',
    auth: PROFILE_WRITE,
    summary: 'My private portrait history',
    response: PortraitHistorySchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(await portraitHistory(serviceContext(c), profileSession(c)));
  },
);

register(
  portraitRoutes,
  'me',
  {
    method: 'post',
    path: '/photos',
    auth: PROFILE_WRITE,
    summary: 'Reserve a personal photo upload with If-Match',
    response: PortraitLeaseSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    return c.json(
      await beginPortrait(serviceContext(c), profileSession(c), c.req.header('if-match')),
    );
  },
);

register(
  portraitRoutes,
  'me',
  {
    method: 'put',
    path: '/photos/{id}',
    auth: PROFILE_WRITE,
    params: IdParamSchema,
    summary: 'Save my portrait with If-Match',
    body: PortraitUploadSchema,
    response: SavedProfileSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    const saved = await uploadPortrait(
      serviceContext(c),
      profileSession(c),
      c.req.valid('param').id,
      c.req.header('if-match'),
      c.req.valid('json').image,
    );
    c.header('etag', saved.etag);
    return c.json(saved);
  },
);

register(
  portraitRoutes,
  'me',
  {
    method: 'get',
    path: '/photos/{id}',
    auth: PROFILE_WRITE,
    params: IdParamSchema,
    summary: 'Read one of my private portraits',
    binary: 'image/png',
  },
  async (c) => {
    const pixels = await readPortrait(
      serviceContext(c),
      profileSession(c),
      c.req.valid('param').id,
    );
    return c.body(pixels as Uint8Array<ArrayBuffer>, 200, {
      'content-type': 'image/png',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
    });
  },
);

register(
  portraitRoutes,
  'me',
  {
    method: 'delete',
    path: '/photo',
    auth: PROFILE_WRITE,
    summary: 'Remove my portrait with If-Match',
    response: SavedProfileSchema,
  },
  async (c) => {
    c.header('cache-control', 'private, no-store');
    const saved = await removePortrait(
      serviceContext(c),
      profileSession(c),
      c.req.header('if-match'),
    );
    c.header('etag', saved.etag);
    return c.json(saved);
  },
);
