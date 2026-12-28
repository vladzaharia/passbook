import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import {
  CorrectionReceiptSchema,
  CorrectionReviewSchema,
  CurrentCorrectionSchema,
  RequestCorrectionSchema,
  ReviewerAssignmentSchema,
  ReviewerReceiptSchema,
  ReviewSubjectSchema,
} from '../../../shared/contracts/person-corrections.ts';
import { limitBody } from '../../platform/body-limit.ts';
import { idempotencyKeyHeader } from '../../platform/idempotency.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { serviceContext } from '../../platform/service-context.ts';
import {
  currentCorrection,
  designateReviewer,
  requestCorrection,
  reviewCorrection,
  reviewSubject,
  withdrawCorrection,
} from '../people/corrections.ts';
import { PROFILE_WRITE, profileSession } from '../people/profile-session.ts';

const CaseId = z.strictObject({ id: IdSchema });
const Admin = { platform: 'platform:users', signIn: 'oidc', stepUp: PROFILE_WRITE.stepUp } as const;
export const myCorrectionRoutes = createRouter();
export const adminCorrectionRoutes = createRouter();
myCorrectionRoutes.use('*', limitBody(2048));
adminCorrectionRoutes.use('*', limitBody(8192));
register(
  myCorrectionRoutes,
  'me',
  {
    method: 'get',
    path: '/',
    summary: 'My latest profile correction request',
    auth: PROFILE_WRITE,
    response: CurrentCorrectionSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(await currentCorrection(serviceContext(c), profileSession(c)));
  },
);
register(
  myCorrectionRoutes,
  'me',
  {
    method: 'post',
    path: '/',
    summary: 'Request a profile correction with If-Match and Idempotency-Key',
    auth: PROFILE_WRITE,
    body: RequestCorrectionSchema,
    response: CorrectionReceiptSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      await requestCorrection(
        serviceContext(c),
        profileSession(c),
        c.req.valid('json'),
        c.req.header('if-match'),
        idempotencyKeyHeader(c.req.header('idempotency-key')),
      ),
    );
  },
);
register(
  myCorrectionRoutes,
  'me',
  {
    method: 'post',
    path: '/{id}/cancel',
    params: CaseId,
    summary: 'Withdraw my pending or disputed profile correction',
    auth: PROFILE_WRITE,
    response: CorrectionReceiptSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      await withdrawCorrection(serviceContext(c), profileSession(c), c.req.valid('param').id),
    );
  },
);
register(
  adminCorrectionRoutes,
  'users',
  {
    method: 'get',
    path: '/subject/{userId}',
    params: z.strictObject({ userId: IdSchema }),
    summary: 'Read reviewer assignment and eligible correction case metadata',
    auth: Admin,
    response: ReviewSubjectSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      await reviewSubject(serviceContext(c), profileSession(c), c.req.valid('param').userId),
    );
  },
);
register(
  adminCorrectionRoutes,
  'users',
  {
    method: 'post',
    path: '/reviewers',
    summary: 'Designate or remove a platform identity reviewer',
    auth: Admin,
    body: ReviewerAssignmentSchema,
    response: ReviewerReceiptSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const { userId, action } = c.req.valid('json');
    return c.json(
      await designateReviewer(serviceContext(c), profileSession(c), userId, action === 'designate'),
    );
  },
);
register(
  adminCorrectionRoutes,
  'users',
  {
    method: 'post',
    path: '/{id}/review',
    params: CaseId,
    summary: 'Review an attended profile correction',
    auth: Admin,
    body: CorrectionReviewSchema,
    response: CorrectionReceiptSchema,
  },
  async (c) => {
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      await reviewCorrection(
        serviceContext(c),
        profileSession(c),
        c.req.valid('param').id,
        c.req.valid('json'),
      ),
    );
  },
);
