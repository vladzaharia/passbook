import type { AppEnv } from '../../platform/env.ts';
import { RateLimitedError } from '../../platform/errors.ts';
import { checkRateLimit } from '../../platform/rate-limit.ts';

/** Every Polaris ID operation start and retry shares this budget per actor, apart from token refresh. */
export async function limitIdpOps(env: AppEnv, actorId: string): Promise<void> {
  if (await checkRateLimit(env, 'RL_IDP_OPS', `RL_IDP_OPS:${actorId}`)) return;
  throw new RateLimitedError(60, 'Too many Polaris ID runs. Wait a minute, then retry.');
}
