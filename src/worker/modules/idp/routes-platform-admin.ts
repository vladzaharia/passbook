import { CursorQuerySchema } from '../../../shared/contracts/common.ts';
import {
  AddPlatformAdminSchema,
  PlatformAdminMemberListSchema,
  PlatformAdminResultSchema,
  RemovePlatformAdminQuerySchema,
} from '../../../shared/contracts/idp-access.ts';
import { IdParamSchema } from '../../../shared/contracts/index.ts';
import { platformActorOf } from '../../platform/actor.ts';
import { createRouter, register } from '../../platform/openapi.ts';
import { ownUse } from '../../platform/router-scope.ts';
import { serviceContext } from '../../platform/service-context.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { reportKeyAdminRefusal } from './actor.ts';
import { forCaller } from './dto-groups.ts';
import { idpIdempotent } from './idempotent.ts';
import { userExists } from './repo-platform-admin.ts';
import { grantPlatformAdmin, removePlatformAdmin } from './service-platform-admin.ts';
import { listPlatformAdmins } from './service-platform-admin-list.ts';
import { removeUnlinkedAdmin } from './service-platform-admin-subject.ts';

const TAG = 'polaris access';
/** A platform admin person signed in with Polaris ID recently: never a key, a Workbench token or a break-glass session. */
const PERSON = { signIn: 'oidc', stepUp: { maxAgeSec: STEP_UP_SECONDS } } as const;
const USER_WRITE = { platform: 'platform:users', ...PERSON } as const;
const GROUP_WRITE = { platform: 'platform:groups', ...PERSON } as const;
const GROUP_READ = { platform: 'platform:groups', key: true } as const;

const noStore = async (
  c: { header: (name: string, value: string) => void },
  next: () => Promise<void>,
) => {
  await next();
  c.header('cache-control', 'no-store');
};

/** Mount at /api/v1/users, before `usersRoutes`. */
export const userPlatformAdminRoutes = createRouter();
ownUse(userPlatformAdminRoutes, reportKeyAdminRefusal);
ownUse(userPlatformAdminRoutes, noStore);

register(
  userPlatformAdminRoutes,
  TAG,
  {
    method: 'post',
    path: '/{id}/platform-admin',
    summary:
      'Make an active user who has signed in with Polaris ID a platform admin. Emails every platform admin. 409 `IDP_ADMIN_TARGET` for any other user. A repeat changes nothing.',
    operationId: 'polaris-access.postUsersByIdPlatformAdmin',
    params: IdParamSchema,
    response: PlatformAdminResultSchema,
    auth: USER_WRITE,
  },
  (c) => {
    const { id } = c.req.valid('param');
    return idpIdempotent(c, null, 200, (ctx) =>
      grantPlatformAdmin(ctx, platformActorOf(c, { scope: 'platform:users' }), id, 'grant'),
    );
  },
);

register(
  userPlatformAdminRoutes,
  TAG,
  {
    method: 'delete',
    path: '/{id}/platform-admin',
    summary:
      "End a platform admin's access and sign them out at once; the Polaris ID group removal follows (`group` is `queued` while it waits). 409 `IDP_ADMIN_SELF`, `IDP_ADMIN_LAST`, `IDP_ADMIN_PINNED`; 429 `IDP_ADMIN_REVOKE_LIMIT` past 3 removals an hour. `group=remove_external` also takes an account that PassBook did not add out of the Polaris ID group. Emails every platform admin.",
    operationId: 'polaris-access.deleteUsersByIdPlatformAdmin',
    params: IdParamSchema,
    query: RemovePlatformAdminQuerySchema,
    response: PlatformAdminResultSchema,
    auth: USER_WRITE,
  },
  (c) => {
    const { id } = c.req.valid('param');
    const external = c.req.valid('query').group === 'remove_external';
    return idpIdempotent(c, null, 200, (ctx) =>
      removePlatformAdmin(ctx, platformActorOf(c, { scope: 'platform:users' }), id, { external }),
    );
  },
);

/** Mount at /api/v1/platform, before `idpGroupsRoutes`: its `{key}` routes would answer for `platform_admin`. */
export const platformAdminMemberRoutes = createRouter();
ownUse(platformAdminMemberRoutes, reportKeyAdminRefusal);
ownUse(platformAdminMemberRoutes, noStore);

register(
  platformAdminMemberRoutes,
  TAG,
  {
    method: 'get',
    path: '/idp/groups/platform_admin/members',
    query: CursorQuerySchema,
    summary:
      'Platform admins: PassBook grants, and accounts Polaris ID lists in the group that have none yet (`polaris_id`). Names and emails are omitted for API-key callers.',
    operationId: 'polaris-groups.getPlatformIdpGroupsPlatformAdminMembers',
    response: PlatformAdminMemberListSchema,
    auth: GROUP_READ,
  },
  async (c) => {
    const actor = platformActorOf(c);
    return c.json(
      forCaller(
        actor,
        await listPlatformAdmins(serviceContext(c), actor, c.req.valid('query').cursor),
      ),
    );
  },
);

register(
  platformAdminMemberRoutes,
  TAG,
  {
    method: 'post',
    path: '/idp/groups/platform_admin/members',
    summary:
      'Add a platform admin, or confirm one an owner added in Polaris ID (writes PassBook only). Same rules as `POST /users/{id}/platform-admin`. 409 `IDP_ADMIN_PENDING_REMOVAL` while a removal is still owed; 503 when the group cannot be read.',
    operationId: 'polaris-groups.postPlatformIdpGroupsPlatformAdminMembers',
    body: AddPlatformAdminSchema,
    response: PlatformAdminResultSchema,
    auth: GROUP_WRITE,
  },
  (c) => {
    const body = c.req.valid('json');
    return idpIdempotent(c, body, 200, (ctx) =>
      grantPlatformAdmin(
        ctx,
        platformActorOf(c, { scope: 'platform:groups' }),
        body.userId,
        'auto',
      ),
    );
  },
);

register(
  platformAdminMemberRoutes,
  TAG,
  {
    method: 'delete',
    path: '/idp/groups/platform_admin/members/{id}',
    summary:
      'Remove a platform admin by user id. Same rules, and `group=remove_external`, as `DELETE /users/{id}/platform-admin`. With `group=remove_external`, `id` may also be the Polaris ID subject of an account that has no PassBook user: it leaves the group (409 `IDP_ADMIN_PINNED` for a pinned subject; 503 `IDP_UNAVAILABLE` if Polaris ID cannot be reached).',
    operationId: 'polaris-groups.deletePlatformIdpGroupsPlatformAdminMembersById',
    params: IdParamSchema,
    query: RemovePlatformAdminQuerySchema,
    response: PlatformAdminResultSchema,
    auth: GROUP_WRITE,
  },
  (c) => {
    const { id } = c.req.valid('param');
    const external = c.req.valid('query').group === 'remove_external';
    return idpIdempotent(c, null, 200, async (ctx) => {
      const actor = platformActorOf(c, { scope: 'platform:groups' });
      if (external && !(await userExists(ctx.env.DB, id)))
        return removeUnlinkedAdmin(ctx, actor, id);
      return removePlatformAdmin(ctx, actor, id, { external });
    });
  },
);
