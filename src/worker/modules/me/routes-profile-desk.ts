import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  DeskAuthorizeResultSchema,
  DeskAuthorizeSchema,
  DeskPreviewResultSchema,
  DeskPreviewSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';

export function registerPrivateDeskRoutes(routes: ReturnType<typeof createRouter>) {
  routes.use('/sharing/*', limitBody(4096));
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/{id}/desk-preview',
      summary: 'Review an attended handoff',
      auth: PROFILE_WRITE,
      params: IdParamSchema,
      body: DeskPreviewSchema,
      response: DeskPreviewResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await previewDeskHandoff(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json').locator,
        ),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/{id}/desk-authorize',
      summary: 'Authorize an attended handoff',
      auth: PROFILE_WRITE,
      params: IdParamSchema,
      body: DeskAuthorizeSchema,
      response: DeskAuthorizeResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await authorizeDeskHandoff(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
      );
    },
  );
}
