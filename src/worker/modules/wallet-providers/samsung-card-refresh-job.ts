import type { ServiceContext } from '../../platform/service-context.ts';
import { systemProjectionCandidate } from './repo-projection-store.ts';
import { CARD_STATE_AHEAD_MS, selectSamsungCardsToRefresh } from './repo-samsung-card-state.ts';
import { refreshSamsungCardState } from './samsung-verification.ts';

/** Job-only: reads candidates without a tenant scope, so no request path may import this file. */
/** The sync job's pass over compiled cards whose row is missing or about to lapse. */
export async function refreshSamsungCardStates(
  ctx: ServiceContext,
  candidates: { id: string; hash: string }[],
): Promise<number> {
  let refreshed = 0;
  for (const item of candidates) {
    const candidate = await systemProjectionCandidate(ctx.env.DB, item.id);
    if (candidate?.candidateHash === item.hash && (await refreshSamsungCardState(ctx, candidate)))
      refreshed++;
  }
  return refreshed;
}

/** The sync job reads every current compiled card again before its row lapses, so request paths never must. */
export async function refreshExpiringSamsungCards(
  ctx: ServiceContext,
  limit: number,
): Promise<number> {
  return refreshSamsungCardStates(
    ctx,
    await selectSamsungCardsToRefresh(ctx.env.DB, ctx.clock.now(), CARD_STATE_AHEAD_MS, limit),
  );
}
