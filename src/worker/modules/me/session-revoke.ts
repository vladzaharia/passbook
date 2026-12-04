import type { ServiceContext } from '../../platform/service-context.ts';
import { revokeAllForUser, revokeOne } from '../auth/sessions.ts';
import * as repo from './repo.ts';

/**
 * Ends a person's sessions, keeping `except`. A caller who signed in by email link ends only email-link
 * sessions: an inbox alone cannot end the same person's Polaris ID sessions.
 */
export async function revokeSessionsFor(
  ctx: ServiceContext,
  userId: string,
  strong: boolean,
  except?: string,
): Promise<number> {
  if (strong) return revokeAllForUser(ctx, userId, except);
  let count = 0;
  for (const s of await repo.listLiveSessions(ctx.env.DB, userId, ctx.clock.now())) {
    if (s.amr !== 'magic_link' || s.id_hash === except) continue;
    if (await revokeOne(ctx, s.id_hash)) count++;
  }
  return count;
}
