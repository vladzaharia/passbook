import type { ServiceContext } from '../../platform/service-context.ts';
import { getOrg } from '../passes/repo-read-issuance.ts';
import { insertSuppression } from './repo-suppression.ts';
import { readUnsubscribeToken } from './suppression.ts';

/** The org name an unsubscribe token names, or null when the token is forged or the org is gone. */
export async function unsubscribeOrgName(ctx: ServiceContext, token: string) {
  const named = await readUnsubscribeToken(ctx.env, token);
  const org = named ? await getOrg(ctx.env.DB, named.orgId) : null;
  return org ? org.name : null;
}

/** Suppresses the token's recipient for its org. False when the token is invalid. */
export async function unsubscribe(ctx: ServiceContext, token: string): Promise<boolean> {
  const named = await readUnsubscribeToken(ctx.env, token);
  if (!named || !(await getOrg(ctx.env.DB, named.orgId))) return false;
  await insertSuppression(ctx.env.DB, {
    id: ctx.ids.id(),
    scope: 'org',
    orgId: named.orgId,
    recipientKey: named.recipientKey,
    reason: 'unsubscribe',
    now: ctx.clock.now(),
  });
  ctx.log.info('email.unsubscribed', { code: 'EMAIL_UNSUBSCRIBED', orgId: named.orgId });
  return true;
}
