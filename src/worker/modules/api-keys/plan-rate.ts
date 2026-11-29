import type { AppEnv } from '../../platform/env.ts';
import { ValidationError } from '../../platform/errors.ts';
import { type ApiPlanRate, type ApiRateTier, apiRateTier } from '../../platform/rate-limit.ts';
import { entitlementRows } from '../../platform/repo-entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** The org's `api.rateTier` and `api.orgRate`, for the budgets a key is charged against. */
export async function planRate(env: AppEnv, orgId: string): Promise<ApiPlanRate> {
  const out: ApiPlanRate = {};
  for (const row of await entitlementRows(env.DB, orgId)) {
    if (row.key === 'api.rateTier') out.rateTier = parseValue(row.value);
    if (row.key === 'api.orgRate') out.orgRate = parseValue(row.value);
  }
  return out;
}

// The column is CHECK json_valid; an unreadable value is left out and the budget falls back to the lowest default.
const parseValue = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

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
  const allowed = apiRateTier(asked, ctx.env, await planRate(ctx.env, orgId));
  if (allowed !== asked)
    throw new ValidationError(
      'Your plan does not include that rate. Pick a lower one.',
      [{ path: 'rateTier', message: 'Above your plan.' }],
      'API_KEY_RATE_ABOVE_PLAN',
    );
  return asked;
}
