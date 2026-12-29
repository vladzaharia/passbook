import type { OpenAPIHono } from '@hono/zod-openapi';
import { IdParamSchema } from '../../../shared/contracts/common.ts';
import {
  RecordApprovalSchema,
  RecordRevisionSchema,
  RecordSnapshotSchema,
  RecordTrustProposalSchema,
} from '../../../shared/contracts/credential-offline.ts';
import {
  RecordAssignmentRequestSchema,
  RecordAssignmentsSchema,
} from '../../../shared/contracts/record-assignments.ts';
import {
  RecordIssueRequestSchema,
  RecordIssueResultSchema,
} from '../../../shared/contracts/record-issue.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { register } from '../../platform/openapi.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { approveTrust, compromiseTrust, proposeTrust } from '../credential-offline/record-keys.ts';
import type { C } from '../passes/http.ts';
import { recordAssignments } from './record-assignments.ts';
import { approveCatalog, proposeCatalog } from './record-catalog.ts';
import { issueForJob } from './record-job-issue.ts';
import { actingIn, orgNotFound } from './route-access.ts';

const auth = {
  human: true,
  orgSso: false,
  requestMode: true,
  signIn: 'oidc',
  stepUp: { maxAgeSec: STEP_UP_SECONDS },
} as const;
const tag = 'nfc-keysets';

async function administrator(c: C, orgId: string) {
  const { ctx, authority } = await actingIn(c, orgId, 'org:manage', orgNotFound);
  if (authority.kind !== 'session' || authority.mode !== 'test') throw new ForbiddenError();
  return { ctx, admin: authority };
}

export function registerRecordCatalogs(router: OpenAPIHono<AppBindings>) {
  register(
    router,
    tag,
    {
      method: 'post',
      path: '/record-catalogs/assignments',
      summary: 'List usable Test Basic assignments for a pass',
      auth,
      body: RecordAssignmentRequestSchema,
      response: RecordAssignmentsSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const request = c.req.valid('json');
      const { admin } = await administrator(c, request.orgId);
      const { ctx, authority } = await actingIn(c, request.orgId, 'passes:operate', orgNotFound);
      return c.json(await recordAssignments(ctx, admin, authority, request.passId));
    },
  );

  register(
    router,
    tag,
    {
      method: 'post',
      path: '/record-catalogs/issue',
      summary: 'Reserve and sign one assigned Basic image for a Test write job',
      auth,
      body: RecordIssueRequestSchema,
      response: RecordIssueResultSchema,
    },
    async (c) => {
      c.header('cache-control', 'private, no-store');
      const request = c.req.valid('json');
      const { ctx, admin } = await administrator(c, request.scope.orgId);
      await actingIn(c, request.scope.orgId, 'passes:operate', orgNotFound);
      return c.json(await issueForJob(ctx, admin, request));
    },
  );

  register(
    router,
    tag,
    {
      method: 'post',
      path: '/record-catalogs/trust',
      summary: 'Propose issuer signing keys in Test',
      auth,
      body: RecordTrustProposalSchema,
      response: RecordRevisionSchema,
    },
    async (c) => {
      const proposal = c.req.valid('json');
      const { ctx, admin } = await administrator(c, proposal.scope.orgId);
      return c.json(await proposeTrust(ctx, admin, proposal));
    },
  );

  register(
    router,
    tag,
    {
      method: 'post',
      path: '/record-catalogs/trust/{id}/approve',
      summary: 'Approve issuer signing keys in Test',
      auth,
      params: IdParamSchema,
      body: RecordApprovalSchema,
      response: RecordRevisionSchema,
    },
    async (c) => {
      const { orgId, digest } = c.req.valid('json');
      const { ctx, admin } = await administrator(c, orgId);
      return c.json(await approveTrust(ctx, admin, c.req.valid('param').id, digest));
    },
  );

  register(
    router,
    tag,
    {
      method: 'post',
      path: '/record-catalogs/trust/{id}/compromise',
      summary: 'Block compromised issuer signing keys',
      auth,
      params: IdParamSchema,
      body: RecordApprovalSchema,
      response: RecordRevisionSchema,
    },
    async (c) => {
      const { orgId, digest } = c.req.valid('json');
      const { ctx, admin } = await administrator(c, orgId);
      return c.json(await compromiseTrust(ctx, admin, c.req.valid('param').id, digest));
    },
  );

  register(
    router,
    tag,
    {
      method: 'post',
      path: '/record-catalogs',
      summary: 'Propose a signed catalog and denial sequence in Test',
      auth,
      body: RecordSnapshotSchema,
      response: RecordRevisionSchema,
    },
    async (c) => {
      const snapshot = c.req.valid('json');
      const { ctx, admin } = await administrator(c, snapshot.scope.orgId);
      return c.json(await proposeCatalog(ctx, admin, snapshot));
    },
  );

  register(
    router,
    tag,
    {
      method: 'post',
      path: '/record-catalogs/{id}/approve',
      summary: 'Approve a signed catalog in Test',
      auth,
      params: IdParamSchema,
      body: RecordApprovalSchema,
      response: RecordRevisionSchema,
    },
    async (c) => {
      const { orgId, digest } = c.req.valid('json');
      const { ctx, admin } = await administrator(c, orgId);
      return c.json(await approveCatalog(ctx, admin, c.req.valid('param').id, digest));
    },
  );
}
