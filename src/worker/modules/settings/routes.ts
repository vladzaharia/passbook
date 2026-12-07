import type { Context } from 'hono';
import { z } from 'zod';
import {
  SettingsImpactSchema,
  SettingsListQuerySchema,
  SettingsListSchema,
  UpdateSettingsSchema,
} from '../../../shared/contracts/index.ts';
import { BadgePolicySchema } from '../../../shared/contracts/scan-badges.ts';
import {
  ReplyToConfirmSchema,
  ReplyToOrgSchema,
  ReplyToStatusSchema,
} from '../../../shared/contracts/settings.ts';
import { bearerOf, requireAdmin, requireCaller } from '../../platform/auth.ts';
import { viaToken } from '../../platform/auth-workbench.ts';
import { TRY_TOKEN_PREFIX } from '../../platform/browser-signals.ts';
import type { AppBindings } from '../../platform/context.ts';
import { ForbiddenError, UnauthenticatedError } from '../../platform/errors.ts';
import { appSessionScope, PersonRequiredError } from '../../platform/errors-denial.ts';
import { createRouter, guard, register } from '../../platform/openapi.ts';
import { declareKeyAccess } from '../../platform/openapi-security.ts';
import { type ServiceContext, serviceContext } from '../../platform/service-context.ts';
import { peekBody, requireStepUp, STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { requestActor } from '../audit/http.ts';
import { configuredNames } from '../auth/service.ts';
import { confirmReplyTo, replyToStatus, resendReplyTo, syncReplyTo } from '../delivery/reply-to.ts';
import { requireTenantSession, tenantAuthorityOf } from '../passes/http.ts';
import { kickCustomerScreens } from '../scan/customer-settings-view.ts';
import { walletProviderEnabled } from '../wallet-providers/provider-policy.ts';
import {
  type BadgeChange,
  badgeChange,
  readBadgePolicy,
  touchesBadgePolicy,
} from './badge-settings.ts';
import { orgIdOfScope } from './registry.ts';
import { listSettings, settingsImpact, settingsRevision, updateSettings } from './service.ts';
import { changesQuoteGuide, changesSignIn, weakensSecurity } from './sign-in-settings.ts';

export const ScopedSettingsListSchema = SettingsListSchema.extend({
  oidc: SettingsListSchema.shape.oidc.optional(),
  /** Badge policy saves: what the change costs. Absent when there is none. */
  warnings: z
    .array(
      z.strictObject({
        key: z.string(),
        code: z.enum(['BADGES_ON', 'LEVEL_LOWERED_TO_LOW']),
        message: z.string(),
      }),
    )
    .optional(),
});

export const settingsRoutes = createRouter();
// The designer reads two org settings on the Workbench token (design §1.8); every other settings call is a session's.
const SETTINGS_READ = /^\/api\/v1\/settings\/?$/;
const sentTryToken = (c: Context): boolean => {
  const sent = bearerOf(c);
  return typeof sent === 'object' && sent !== null && sent.token.startsWith(TRY_TOKEN_PREFIX);
};
const tokenRead = requireCaller({ scope: 'org:read', capability: 'org:read' });
guard(
  settingsRoutes,
  declareKeyAccess(
    (c, next) =>
      c.req.method === 'GET' && SETTINGS_READ.test(c.req.path) && sentTryToken(c)
        ? tokenRead(c, next)
        : requireTenantSession(c, next),
    { read: [] },
  ),
);
/** What a token may read: the website and the time zone the previews draw. Nothing that signs anyone in or reaches out. */
export const TOKEN_SETTINGS: ReadonlySet<string> = new Set(['org.website', 'org.timeZone']);
// A platform sign-in or account-linking setting (auth.*, oidc.*) reopens or loosens who gets in.
settingsRoutes.put(
  '/',
  requireStepUp(STEP_UP_SECONDS, async (c) => {
    const { scope, values } = await peekBody(c);
    if (scope === 'platform')
      return changesSignIn(values) || changesQuoteGuide(values) || weakensSecurity(values);
    // The badge switch both ways, and any weakened level or override rule (contracts/assurance.ts).
    // Decided first, so its revision is always recorded for the write's fence.
    return (
      (await badgeNeedsStepUp(c, scope, values)) ||
      changesApprovalPin(values) ||
      weakensSecurity(values)
    );
  }),
  // A key never sets the approval PIN mode: the person who owns the org does, with a fresh sign-in (D29).
  async (c, next) => {
    const { scope, values } = await peekBody(c);
    if (
      scope !== 'platform' &&
      c.var.auth?.kind === 'api_key' &&
      (changesApprovalPin(values) || (await badgeNeedsStepUp(c, scope, values)))
    )
      throw new PersonRequiredError();
    await next();
  },
);

/** The step-up decision per request: the handler writes against the revision it was read at. */
const badgeDecisions = new WeakMap<Request, BadgeChange>();

async function badgeNeedsStepUp(c: Context<AppBindings>, scope: unknown, values: unknown) {
  if (typeof scope !== 'string' || !touchesBadgePolicy(values)) return false;
  const ctx = serviceContext(c);
  // Authority before the policy read: a step-up answer must not reveal another org's levels.
  await scopeAuthority(c, ctx, scope, 'org:manage');
  const change = await badgeChange(ctx, scope, values as Record<string, unknown>);
  badgeDecisions.set(c.req.raw, change);
  return change.stepUp;
}

const changesApprovalPin = (values: unknown): boolean =>
  typeof values === 'object' && values !== null && 'scan.approvalPin' in values;

async function scopeAuthority(
  c: Context<AppBindings>,
  ctx: ServiceContext,
  scope: string,
  capability: 'org:read' | 'org:manage',
) {
  if (scope === 'platform') {
    await requireAdmin(c, async () => {});
    return undefined;
  }
  const orgId = orgIdOfScope(scope);
  if (!orgId) throw new ForbiddenError();
  const auth = c.var.auth;
  if (auth?.kind !== 'session') throw new UnauthenticatedError();
  const authority = await tenantAuthorityOf(ctx, auth, orgId, capability);
  if (authority.kind !== 'session') throw new ForbiddenError();
  return authority;
}

export function oidcInfo(c: Context<AppBindings>) {
  return {
    issuer: c.env.OIDC_ISSUER,
    platformAdminGroup: configuredNames(c.env, 'OIDC_PLATFORM_ADMIN_GROUP'),
    adminGroup: configuredNames(c.env, 'OIDC_ADMIN_GROUP'),
    developerGroup: configuredNames(c.env, 'OIDC_DEVELOPER_GROUP'),
    userGroup: configuredNames(c.env, 'OIDC_USER_GROUP'),
    platformAdminPinned: configuredNames(c.env, 'OIDC_PLATFORM_ADMIN_SUBJECTS').length,
    consoleGroupRequired: c.env.OIDC_CONSOLE_GROUP_REQUIRED === 'true',
  };
}

export const releaseInfo = () => ({
  google: walletProviderEnabled('google'),
  samsung: walletProviderEnabled('samsung'),
});

register(
  settingsRoutes,
  'settings',
  {
    method: 'get',
    path: '/',
    summary: 'Read settings',
    query: SettingsListQuerySchema,
    response: ScopedSettingsListSchema,
  },
  async (c) => {
    const { scope } = c.req.valid('query');
    const ctx = serviceContext(c);
    if (ctx.client === 'app' && scope === 'platform') throw appSessionScope();
    if (viaToken(c.var.auth)) {
      const orgId = orgIdOfScope(scope);
      if (!c.var.auth || !orgId) throw new ForbiddenError();
      await tenantAuthorityOf(ctx, c.var.auth, orgId, 'org:read');
      const own = await listSettings(ctx, scope);
      return c.json({
        items: own.filter((i) => TOKEN_SETTINGS.has(i.key)),
        ...(await settingsRevision(ctx, scope)),
      });
    }
    await scopeAuthority(c, ctx, scope, 'org:read');
    const items = await listSettings(ctx, scope);
    return c.json({
      items,
      ...(await settingsRevision(ctx, scope)),
      ...(scope === 'platform' ? { oidc: oidcInfo(c), released: releaseInfo() } : {}),
    });
  },
);

register(
  settingsRoutes,
  'settings',
  {
    method: 'put',
    path: '/',
    summary: 'Update settings',
    body: UpdateSettingsSchema,
    response: ScopedSettingsListSchema,
  },
  async (c) => {
    const input = c.req.valid('json');
    const ctx = serviceContext(c);
    const authority = await scopeAuthority(c, ctx, input.scope, 'org:manage');
    const auth = c.var.auth;
    // requireAdmin already proved a live admin session; the platform grant re-checks it at commit.
    const admin =
      input.scope === 'platform' && auth?.kind === 'session'
        ? { userId: auth.userId, sessionId: auth.sessionId }
        : undefined;
    // A policy change committed after the step-up decision moves the revision, so this write 409s.
    const change =
      badgeDecisions.get(c.req.raw) ?? (await badgeChange(ctx, input.scope, input.values));
    const { warnings } = change;
    const items = await updateSettings(
      ctx,
      requestActor(c),
      {
        ...input,
        configRevision: input.configRevision ?? change.configRevision,
        stepUp: change.stepUp,
      },
      authority,
      admin,
    );
    const orgId = orgIdOfScope(input.scope);
    if (orgId && 'support.email' in input.values) {
      const support = items.find((item) => item.key === 'support.email')?.value;
      await syncReplyTo(ctx, orgId, typeof support === 'string' ? support : null);
    }
    // Screens read the org default when they load their settings: tell them to read it again.
    if (orgId && Object.keys(input.values).some((key) => key.startsWith('screen.customer.')))
      await kickCustomerScreens(ctx, orgId);
    return c.json({
      items,
      ...(warnings.length ? { warnings } : {}),
      ...(await settingsRevision(ctx, input.scope)),
      ...(input.scope === 'platform' ? { oidc: oidcInfo(c), released: releaseInfo() } : {}),
    });
  },
);

register(
  settingsRoutes,
  'settings',
  {
    method: 'get',
    path: '/impact',
    summary: 'Users who sign in by email only',
    response: SettingsImpactSchema,
  },
  async (c) => {
    await requireAdmin(c, async () => {});
    return c.json(await settingsImpact(serviceContext(c)));
  },
);

register(
  settingsRoutes,
  'settings',
  {
    method: 'get',
    path: '/badge-policy',
    summary: "The org's BadgeIn policy",
    query: ReplyToOrgSchema,
    response: BadgePolicySchema,
  },
  async (c) => {
    const { orgId } = c.req.valid('query');
    const ctx = serviceContext(c);
    await scopeAuthority(c, ctx, `org:${orgId}`, 'org:read');
    return c.json((await readBadgePolicy(ctx, orgId)).policy);
  },
);

register(
  settingsRoutes,
  'settings',
  {
    method: 'get',
    path: '/reply-to',
    summary: "Whether the org's support address is confirmed as reply-to",
    query: ReplyToOrgSchema,
    response: ReplyToStatusSchema,
  },
  async (c) => {
    const { orgId } = c.req.valid('query');
    const ctx = serviceContext(c);
    await scopeAuthority(c, ctx, `org:${orgId}`, 'org:read');
    return c.json(await replyToStatus(ctx, orgId));
  },
);

register(
  settingsRoutes,
  'settings',
  {
    method: 'post',
    path: '/reply-to/resend',
    summary: 'Send the reply-to confirmation link again',
    body: ReplyToOrgSchema,
    response: ReplyToStatusSchema,
  },
  async (c) => {
    const { orgId } = c.req.valid('json');
    const ctx = serviceContext(c);
    await scopeAuthority(c, ctx, `org:${orgId}`, 'org:manage');
    await resendReplyTo(ctx, orgId);
    return c.json(await replyToStatus(ctx, orgId));
  },
);

register(
  settingsRoutes,
  'settings',
  {
    method: 'post',
    path: '/reply-to/confirm',
    summary: 'Confirm the support address as reply-to with the emailed token',
    body: ReplyToConfirmSchema,
    response: ReplyToStatusSchema,
  },
  async (c) => {
    const { orgId, token } = c.req.valid('json');
    const ctx = serviceContext(c);
    await scopeAuthority(c, ctx, `org:${orgId}`, 'org:manage');
    await confirmReplyTo(ctx, orgId, token);
    return c.json(await replyToStatus(ctx, orgId));
  },
);
