import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  DeskAuthorizeResultSchema,
  DeskAuthorizeSchema,
  DeskPreviewResultSchema,
  DeskPreviewSchema,
  ProfileResetApprovalSchema,
  ProfileResetPreviewSchema,
  ProfileResetReceiptSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { PROFILE_READ, PROFILE_WRITE, profileSession } from '../people/profile-session.ts';
import { approveReset, previewReset } from '../people/reset-approval.ts';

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
  register(
    routes,
    'me',
    {
      method: 'get',
      path: '/sharing/{id}/desk-reset',
      summary: 'Review a fresh desk request',
      auth: PROFILE_READ,
      params: IdParamSchema,
      response: ProfileResetPreviewSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await previewReset(serviceContext(c), profileSession(c), c.req.valid('param').id),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/{id}/desk-reset',
      summary: 'Approve a fresh desk request',
      auth: PROFILE_WRITE,
      params: IdParamSchema,
      body: ProfileResetApprovalSchema,
      response: ProfileResetReceiptSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      return c.json(
        await approveReset(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          c.req.header('Idempotency-Key'),
        ),
      );
    },
  );
}
