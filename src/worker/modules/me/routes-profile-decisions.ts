import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  CustomerChoiceSchema,
  CustomerReturnSchema,
  CustomerVisitNoticeSchema,
} from '../../../shared/contracts/profile-customer.ts';
import {
  ProfileDecisionInputSchema,
  ProfileDecisionNoticeSchema,
  ProfileDecisionReceiptSchema,
  UpdateSampleSchema,
} from '../../../shared/contracts/profile-decision.ts';
import { ReceiptPreviewSchema } from '../../../shared/contracts/profile-receipt.ts';
import {
  ProfileSharingItemSchema,
  ProfileSharingListSchema,
  ProfileSharingQuerySchema,
  ProfileSharingReviewSchema,
} from '../../../shared/contracts/profile-sharing-inbox.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { idempotencyKeyHeader } from '../../platform/idempotency.ts';
import { type createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { visitChoice, visitNotice } from '../people/customer-return.ts';
import { decideProfileRequest } from '../people/decision.ts';
import { PROFILE_READ, PROFILE_WRITE, profileSession } from '../people/profile-session.ts';
import { updateProfileSample } from '../people/sample.ts';
import {
  profileSharingInbox,
  reviewSharingRequest,
  reviewVisitReceipt,
} from '../people/sharing-inbox.ts';

export function registerProfileDecisions(routes: ReturnType<typeof createRouter>) {
  routes.use('/sharing/*', limitBody(4096));
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/{id}/sample',
      auth: PROFILE_WRITE,
      summary: 'Change my sample profile for this Test organization',
      params: IdParamSchema,
      body: UpdateSampleSchema,
      response: ProfileDecisionNoticeSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await updateProfileSample(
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
      method: 'post',
      path: '/sharing/receipt/preview',
      auth: PROFILE_WRITE,
      summary: 'Find my pending receipt request for this visit',
      body: ReceiptPreviewSchema,
      response: ProfileSharingItemSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await reviewVisitReceipt(serviceContext(c), profileSession(c), c.req.valid('json').locator),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/visit/preview',
      auth: PROFILE_WRITE,
      summary: 'Review a private request from the current visit',
      body: CustomerReturnSchema,
      response: CustomerVisitNoticeSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await visitNotice(serviceContext(c), profileSession(c), c.req.valid('json').locator),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/visit/decision',
      auth: PROFILE_WRITE,
      summary: 'Confirm sharing for the current visit',
      body: CustomerChoiceSchema,
      response: ProfileDecisionReceiptSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await visitChoice(
          serviceContext(c),
          profileSession(c),
          c.req.valid('json'),
          idempotencyKeyHeader(c.req.header('idempotency-key')),
        ),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'get',
      path: '/sharing',
      auth: PROFILE_READ,
      summary: 'My sharing requests',
      query: ProfileSharingQuerySchema,
      response: ProfileSharingListSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await profileSharingInbox(serviceContext(c), profileSession(c), c.req.valid('query')),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'get',
      path: '/sharing/{id}',
      auth: PROFILE_READ,
      summary: 'Review a sharing request',
      params: IdParamSchema,
      response: ProfileSharingReviewSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await reviewSharingRequest(serviceContext(c), profileSession(c), c.req.valid('param').id),
      );
    },
  );
  register(
    routes,
    'me',
    {
      method: 'post',
      path: '/sharing/{id}',
      auth: PROFILE_WRITE,
      summary: 'Decide a sharing request',
      params: IdParamSchema,
      body: ProfileDecisionInputSchema,
      response: ProfileDecisionReceiptSchema,
    },
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      return c.json(
        await decideProfileRequest(
          serviceContext(c),
          profileSession(c),
          c.req.valid('param').id,
          c.req.valid('json'),
          idempotencyKeyHeader(c.req.header('idempotency-key')),
        ),
      );
    },
  );
}
