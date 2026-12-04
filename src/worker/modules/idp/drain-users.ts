import { auditEffect, type Who } from './effects.ts';
import { idpCodeOf } from './errors.ts';
import { forgetUsersMember, recordUsersAdded, usersMemberOf } from './repo-users-member.ts';
import { type RunEnv, rpcCtx } from './run-env.ts';

/**
 * The Polaris ID `users` group (PM4). Wanted: an active PassBook user or an open invitation claim, so a
 * first sign-in works before any session exists. PassBook removes only a member it added (a row in
 * `idp_users_member`); one added in Polaris ID is external and stays, and one the owner took out is not
 * put back until PassBook stops wanting and wants it again.
 */
export async function usersStep(
  env: RunEnv,
  who: Who,
  f: { wanted: boolean; present: boolean; ready: boolean },
): Promise<void> {
  const { ctx, dry } = env;
  if (env.members === false) return;
  const db = ctx.env.DB;
  const mine = await usersMemberOf(db, who.subject);
  if (f.wanted && !f.present && !mine && f.ready) {
    const result = await call(env, who, true, 'drain');
    if (result && !dry) {
      if (result === 'added') await auditEffect(ctx, 'idp.access_added', who, { target: 'users' });
      if (result !== 'already')
        await recordUsersAdded(db, who.subject, who.userId, ctx.clock.now());
    }
  } else if (!f.wanted && mine) {
    if (f.present) {
      const result = await call(env, who, false, 'no_reason');
      if (!result || dry) return;
      if (result === 'removed')
        await auditEffect(ctx, 'idp.access_removed', who, { target: 'users', reason: 'no_reason' });
    }
    if (!dry) await forgetUsersMember(db, who.subject);
  }
}

/** One `setProtectedMember`; a refusal (an admin account, a key user) is logged and left, never retried. */
async function call(env: RunEnv, who: Who, member: boolean, why: string) {
  try {
    const out = await env.rpc.setProtectedMember(
      who.subject,
      'users',
      member,
      rpcCtx(env, 'drain', why),
    );
    return out.dryRun ? null : out.result;
  } catch (error) {
    if (idpCodeOf(error) !== 'IDP_REFUSED') throw error;
    env.ctx.log.warn('idp.users_refused', { code: 'IDP_REFUSED', userId: who.userId });
    return null;
  }
}
