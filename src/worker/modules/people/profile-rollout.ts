import { writeEvent } from '../../platform/analytics.ts';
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

/** Explicit opt-in per surface on a Test installation. Missing, malformed and Live are always closed. */
export function profileEnabled(
  ctx: ServiceContext,
  surface: Surface,
  mode: 'test' | 'live',
  site?: Site,
): boolean {
  if (mode !== 'test') return false;
  const orgs = ids(ctx.env.PROFILE_TEST_ORG_IDS);
  const sessions = ids(ctx.env.PROFILE_TEST_SESSION_IDS);
  if (
    surfaceEnabled(ctx, surface) &&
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

/** Filter pending notices before cursor pagination. Past grants remain visible for withdrawal. */
export function promptOrganizations(ctx: ServiceContext) {
  return ctx.env.PROFILE_PROMPTS_ENABLED === '1' ? ids(ctx.env.PROFILE_TEST_ORG_IDS) : [];
}

/** Limit pending work before applying the batch limit. Retractions remain eligible everywhere. */
export function deliveryOrganizations(ctx: ServiceContext) {
  return ctx.env.PROFILE_DELIVERY_ENABLED === '1' ? ids(ctx.env.PROFILE_TEST_ORG_IDS) : [];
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
