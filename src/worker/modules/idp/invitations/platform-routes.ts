import { IdParamSchema, OkSchema } from '../../../../shared/contracts/common.ts';
import {
  CreatePlatformInvitationSchema,
  type PlatformInvitationCreated,
  PlatformInvitationCreatedSchema,
  PlatformInvitationListQuerySchema,
  PlatformInvitationListSchema,
} from '../../../../shared/contracts/platform-invitations.ts';
import { platformActorOf } from '../../../platform/actor.ts';
import { createRouter, register } from '../../../platform/openapi.ts';
import { serviceContext } from '../../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../../platform/sign-in-guard.ts';
import { idempotentSecret } from '../../api-keys/idempotent-secret.ts';
import { listPlatformInvitations } from './platform-list.ts';
import {
  createPlatformInvitation,
  resendPlatformInvitation,
  revokePlatformInvitation,
} from './platform-service.ts';

const TAG = 'platform invitations';
/** A platform invitation puts a person in groups other apps trust: a platform admin signed in with Polaris ID (step-up to write); a Platform key may read. */
const READ = { platform: 'platform:users', key: true, signIn: 'oidc' } as const;
/** Creating or resending one adds a person to groups other apps trust: a person only, never a key (D11b-03). */
const WRITE = {
  platform: 'platform:users',
  signIn: 'oidc',
  stepUp: { maxAgeSec: STEP_UP_SECONDS },
} as const;
/** The stored copy of a replayable answer never holds the link. */
const withoutLink = ({ link: _link, ...rest }: PlatformInvitationCreated) => rest;

/** Mount at /api/v1/platform. */
export const platformInvitationRoutes = createRouter();
platformInvitationRoutes.use('/invitations/*', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

register(
  platformInvitationRoutes,
  TAG,
  {
    method: 'post',
    path: '/invitations',
    summary: 'Provision a person: Polaris ID access, roles and an organization',
    auth: WRITE,
    body: CreatePlatformInvitationSchema,
    response: PlatformInvitationCreatedSchema,
    status: 201,
    codes: [
      'IDP_DRY_RUN',
      'IDP_UNAVAILABLE',
      'ACCESS_REQUEST_NOT_PENDING',
      'PLATFORM_INVITE_PENDING',
      'PROVISION_ORG_NOT_FOUND',
      'PROVISION_ORG_PERSONAL',
      'PROVISION_SLUG_TAKEN',
      'PROVISION_RATE',
      'PROVISION_SEND_FAILED',
    ],
  },
  (c) => {
    const body = c.req.valid('json');
    const ctx = serviceContext(c);
    const actor = platformActorOf(c, { scope: 'platform:users' });
    return idempotentSecret(
      c,
      ctx,
      null,
      body,
      201,
      () => createPlatformInvitation(ctx, actor, body),
      withoutLink,
    );
  },
);

register(
  platformInvitationRoutes,
  TAG,
  {
    method: 'get',
    path: '/invitations',
    summary: 'List platform invitations',
    auth: READ,
    query: PlatformInvitationListQuerySchema,
    response: PlatformInvitationListSchema,
  },
  async (c) => {
    platformActorOf(c);
    return c.json(await listPlatformInvitations(serviceContext(c), c.req.valid('query')));
  },
);

register(
  platformInvitationRoutes,
  TAG,
  {
    method: 'delete',
    path: '/invitations/{id}',
    summary: 'Revoke a platform invitation',
    auth: WRITE,
    params: IdParamSchema,
    response: OkSchema,
    codes: ['PLATFORM_INVITE_CONFLICT'],
  },
  async (c) => {
    await revokePlatformInvitation(
      serviceContext(c),
      platformActorOf(c, { scope: 'platform:users' }),
      c.req.valid('param').id,
    );
    return c.json({ ok: true as const });
  },
);

register(
  platformInvitationRoutes,
  TAG,
  {
    method: 'post',
    path: '/invitations/{id}/resend',
    summary: 'Send a platform invitation again with a new link',
    auth: WRITE,
    params: IdParamSchema,
    response: PlatformInvitationCreatedSchema,
    status: 201,
    codes: [
      'IDP_DRY_RUN',
      'IDP_UNAVAILABLE',
      'ACCESS_REQUEST_NOT_PENDING',
      'PLATFORM_INVITE_CONFLICT',
      'PROVISION_ORG_NOT_FOUND',
      'PROVISION_ORG_PERSONAL',
      'PROVISION_SLUG_TAKEN',
      'PROVISION_RATE',
      'PROVISION_SEND_FAILED',
    ],
  },
  (c) => {
    const { id } = c.req.valid('param');
    const ctx = serviceContext(c);
    const actor = platformActorOf(c, { scope: 'platform:users' });
    return idempotentSecret(
      c,
      ctx,
      null,
      { id },
      201,
      () => resendPlatformInvitation(ctx, actor, id),
      withoutLink,
    );
  },
);
