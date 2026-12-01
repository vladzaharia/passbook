import type { ServiceContext } from '../../platform/service-context.ts';

/** Lookup, code and confirm answer at max(elapsed, 400 ms): a floor, so a hit and a miss take the same time. */
export const RESPONSE_FLOOR_MS = 400;

export async function withFloor<T>(ctx: ServiceContext, work: () => Promise<T>): Promise<T> {
  const start = ctx.clock.now();
  try {
    return await work();
  } finally {
    const rest = RESPONSE_FLOOR_MS - (ctx.clock.now() - start);
    if (rest > 0) await ctx.clock.sleep?.(rest);
  }
}
