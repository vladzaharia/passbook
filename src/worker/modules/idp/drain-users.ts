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

/** Left for the next run: a budget, a breaker or a freeze never blocks the rest of a drain. */
const LATER = new Set(['IDP_BUDGET', 'IDP_FROZEN', 'IDP_BREAKER']);

/**
 * The Polaris ID `users` group (PM4). Wanted: an active PassBook user or an open invitation claim, so a
 * first sign-in works before any session exists. PassBook removes only a member it added (a row in
 * `idp_users_member`, written `pending` before the add); one added in Polaris ID is external and stays.
 * One the owner took out becomes `declined`: not put back, and a later re-add is external. Runs last in a
 * drain, so it never delays a disable.
 */
export async function usersStep(
  env: RunEnv,
  who: Who,
  f: { wanted: boolean; present: boolean; ready: boolean },
): Promise<void> {
  if (env.members !== true) return;
  try {
    await step(env, who, f);
  } catch (error) {
    const code = idpCodeOf(error);
    if (!code || !LATER.has(code)) throw error;
    env.ctx.log.warn('idp.users_later', { code, userId: who.userId });
  }
}

async function step(
  env: RunEnv,
  who: Who,
  f: { wanted: boolean; present: boolean; ready: boolean },
): Promise<void> {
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
      if (dry) return;
      if (result === null) {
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
  if (result === 'added') {
    await setUsersState(db, who.subject, 'confirmed');
    await auditEffect(ctx, 'idp.access_added', who, { target: 'users' });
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
    return out.dryRun ? null : out.result;
  } catch (error) {
    if (idpCodeOf(error) !== 'IDP_REFUSED') throw error;
    env.ctx.log.warn('idp.users_refused', { code: 'IDP_REFUSED', userId: who.userId });
    return null;
  }
}
