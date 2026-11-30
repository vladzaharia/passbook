import { entitlementsOf, entitlementsOfRows } from '../../platform/entitlements.ts';
import { ValidationError } from '../../platform/errors.ts';
import { type ApiPlanRate, type ApiRateTier, apiRateTier } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** The `api.rateTier` and `api.orgRate` of entitlement rows already read; an invalid value is logged and left out. */
export function planRateOf(
  ctx: Pick<ServiceContext, 'log'>,
  orgId: string,
  rows: readonly { key: string; value: string }[],
): ApiPlanRate {
  const e = entitlementsOfRows(ctx, orgId, rows);
  return { rateTier: e['api.rateTier'], orgRate: e['api.orgRate'] };
}

/** The org's plan rates, for the budgets a key is charged against. */
export async function planRate(ctx: ServiceContext, orgId: string): Promise<ApiPlanRate> {
  const e = await entitlementsOf(ctx, orgId);
  return { rateTier: e['api.rateTier'], orgRate: e['api.orgRate'] };
}

/** The tier a new key is minted at: null follows the default, and nothing above the plan's `api.rateTier`. */
export async function mintRateTier(
  ctx: ServiceContext,
  orgId: string | null,
  asked: ApiRateTier | undefined,
): Promise<ApiRateTier | null> {
  if (asked === undefined) return null;
  if (orgId === null)
    throw new ValidationError('A platform key has no rate tier.', [], 'API_KEY_RATE_PLATFORM');
  // A plan that is missing or invalid allows t600 only, as `apiRateTier` caps it.
  const allowed = apiRateTier(asked, ctx.env, await planRate(ctx, orgId));
  if (allowed !== asked)
    throw new ValidationError(
      'Your plan does not include that rate. Pick a lower one.',
      [{ path: 'rateTier', message: 'Above your plan.' }],
      'API_KEY_RATE_ABOVE_PLAN',
    );
  return asked;
}

/** The tier a stored key effectively runs at, for capping a child key. */
export async function effectiveKeyTier(
  ctx: ServiceContext,
  key: { rate_tier: ApiRateTier | null; org_id: string | null },
): Promise<ApiRateTier> {
  return apiRateTier(
    key.rate_tier,
    ctx.env,
    key.org_id ? await planRate(ctx, key.org_id) : undefined,
  );
}
