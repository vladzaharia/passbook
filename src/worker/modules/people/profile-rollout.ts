import { writeEvent } from '../../platform/analytics.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';

type Surface = 'prompts' | 'views' | 'delivery';
type Result = 'error' | 'conflict' | 'propagated' | 'blocked';

interface Site {
  orgId: string;
  /** Omit only on account and administrative paths without a scanner. */
  sessionId?: string;
}

function ids(value: string | undefined) {
  if (value === undefined) return null;
  const entries = value.split(',');
  return entries.length <= 32 && entries.every((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id))
    ? entries
    : [];
}

export function privateProfileEnabled(ctx: ServiceContext, userId: string): boolean {
  const users = ids(ctx.env.PROFILE_TEST_USER_IDS);
  return ctx.env.PROFILE_PRIVATE_ENABLED === '1' && (users === null || users.includes(userId));
}

export function requirePrivateProfile(ctx: ServiceContext, userId: string): void {
  if (!privateProfileEnabled(ctx, userId))
    throw new ForbiddenError('Personal details are unavailable.', 'PROFILE_UNAVAILABLE');
}

function surfaceEnabled(ctx: ServiceContext, surface: Surface) {
  switch (surface) {
    case 'prompts':
      return ctx.env.PROFILE_PROMPTS_ENABLED === '1';
    case 'views':
      return ctx.env.PROFILE_VIEWS_ENABLED === '1';
    case 'delivery':
      return ctx.env.PROFILE_DELIVERY_ENABLED === '1';
  }
}

function rolloutScope(ctx: ServiceContext, surface: Surface) {
  const sessions = ids(ctx.env.PROFILE_TEST_SESSION_IDS);
  const orgs =
    surfaceEnabled(ctx, surface) && sessions?.length !== 0 ? ids(ctx.env.PROFILE_TEST_ORG_IDS) : [];
  return { orgs, sessions };
}

/** Explicit opt-in per surface on a Test installation. Missing, malformed and Live are always closed. */
export function profileEnabled(
  ctx: ServiceContext,
  surface: Surface,
  mode: 'test' | 'live',
  site?: Site,
): boolean {
  if (mode !== 'test') return false;
  const { orgs, sessions } = rolloutScope(ctx, surface);
  if (
    (!orgs || (site && orgs.includes(site.orgId))) &&
    (!sessions || site?.sessionId === undefined || sessions.includes(site.sessionId))
  )
    return true;
  recordProfileEvent(ctx, surface, 'blocked');
  return false;
}

export function profileEnabledForScanner(
  ctx: ServiceContext,
  surface: Surface,
  actor: Pick<ScanActor, 'mode' | 'orgId' | 'scanningSession'>,
) {
  return profileEnabled(ctx, surface, actor.mode, {
    orgId: actor.orgId,
    sessionId: actor.scanningSession?.id ?? '',
  });
}

/** A new required check needs both a customer decision and a staffed view. Existing pins survive rollback. */
export function requireProfileActivation(
  ctx: ServiceContext,
  orgId: string,
  mode: 'test' | 'live',
) {
  const site = { orgId };
  if (profileEnabled(ctx, 'prompts', mode, site) && profileEnabled(ctx, 'views', mode, site))
    return;
  throw new ConflictError(
    'Required sharing needs Test prompts and staff views enabled for this organization.',
    'TEMPLATE_RELEASE_CONFLICT',
  );
}

/** Filter pending notices before cursor pagination. Past grants remain visible for withdrawal. */
export function promptOrganizations(ctx: ServiceContext) {
  return rolloutScope(ctx, 'prompts').orgs;
}

/** Limit pending work before applying the batch limit. Retractions remain eligible everywhere. */
export function deliveryOrganizations(ctx: ServiceContext) {
  return rolloutScope(ctx, 'delivery').orgs;
}

/** A platform aggregate only. Never include tenant, site, wearer, scanner, request or field identifiers. */
export function recordProfileEvent(
  ctx: ServiceContext,
  surface: Surface,
  result: Result,
  durationMs?: number,
) {
  writeEvent(
    ctx.env,
    {
      event: 'profile.rollout',
      mode: 'test',
      outcome: `${surface}.${result}`,
      value:
        durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 1,
    },
    ctx.log,
  );
}
