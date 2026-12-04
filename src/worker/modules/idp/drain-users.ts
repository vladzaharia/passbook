import { auditEffect, type Who } from './effects.ts';
import { idpCodeOf } from './errors.ts';
import {
  backfillUsersUser,
  clearUsersRefused,
  forgetUsersMember,
  markUsersRefused,
  recordUsersPending,
  setUsersState,
  usersMemberOf,
} from './repo-users-member.ts';
import { type RunEnv, rpcCtx } from './run-env.ts';

/**
 * The Polaris ID `users` group (PM4). Wanted: an active PassBook user or an open invitation claim, so a
 * first sign-in works before any session exists. PassBook removes only a member it added (a row in
 * `idp_users_member`, written `pending` before the add); one added in Polaris ID is external and stays.
 * One the owner took out becomes `declined`: not put back, and a later re-add is external. Runs last in a
 * drain, so it never delays a disable; a budget, breaker or freeze error reaches the drain's failure handler,
 * which keeps the dirty mark for the next run.
 */
export async function usersStep(
  env: RunEnv,
  who: Who,
  f: { wanted: boolean; present: boolean; ready: boolean },
): Promise<void> {
  if (env.members !== true) return;
  const { ctx, dry } = env;
  const db = ctx.env.DB;
  const mine = await usersMemberOf(db, who.subject);
  if (mine && !mine.user_id && who.userId && !dry)
    await backfillUsersUser(db, who.subject, who.userId);

  if (!f.wanted) {
    if (!mine) return;
    const ours = mine.state !== 'declined';
    if (ours && f.present) {
      if (mine.refused_at !== null) return;
      const result = await call(env, who, false, 'no_reason');
      if (dry || result === 'dry') return;
      if (result === 'refused') {
        await markUsersRefused(db, who.subject, ctx.clock.now());
        return;
      }
      if (result === 'removed')
        await auditEffect(ctx, 'idp.access_removed', who, { target: 'users', reason: 'no_reason' });
    }
    if (!dry) await forgetUsersMember(db, who.subject);
    return;
  }

  if (mine?.state === 'declined') return;
  if (f.present) {
    if (dry || !mine) return;
    if (mine.state === 'pending') await setUsersState(db, who.subject, 'confirmed');
    else if (mine.refused_at !== null) await clearUsersRefused(db, who.subject);
    return;
  }
  if (mine?.state === 'confirmed') {
    // Absent though we added it: the owner took it out.
    if (!dry) await setUsersState(db, who.subject, 'declined');
    return;
  }
  if (!f.ready) return;
  if (!dry && !mine) await recordUsersPending(db, who.subject, who.userId, ctx.clock.now());
  const result = await call(env, who, true, 'drain');
  if (dry) return;
  if (result === 'dry') {
    // Nothing was added: a row left pending would claim a later external member.
    if (!mine) await forgetUsersMember(db, who.subject);
    return;
  }
  if (result === 'added') {
    await setUsersState(db, who.subject, 'confirmed');
    await auditEffect(ctx, 'idp.access_added', who, { target: 'users' });
  } else if (result === 'already' && mine?.state === 'pending') {
    // A crash after the add, then a stale lookup: the member is ours.
    await setUsersState(db, who.subject, 'confirmed');
  } else await forgetUsersMember(db, who.subject);
}

/** One `setProtectedMember`; a refusal (an admin account, a key user) is logged once and left, never retried. */
async function call(env: RunEnv, who: Who, member: boolean, why: string) {
  try {
    const out = await env.rpc.setProtectedMember(
      who.subject,
      'users',
      member,
      rpcCtx(env, 'drain', why),
    );
    return out.dryRun ? ('dry' as const) : out.result;
  } catch (error) {
    if (idpCodeOf(error) !== 'IDP_REFUSED') throw error;
    env.ctx.log.warn('idp.users_refused', { code: 'IDP_REFUSED', userId: who.userId });
    return 'refused' as const;
  }
}
