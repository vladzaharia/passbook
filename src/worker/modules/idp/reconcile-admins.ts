import { configuredNames } from '../auth/service.ts';
import { auditEffect, endSessions, noteDrift, type Who } from './effects.ts';
import { revokeAdmin } from './repo-admin-revoke.ts';
import { type DriftRow, resolveDrift } from './repo-drift.ts';
import { markUserDirty } from './repo-platform-admin.ts';
import { liveAdminGrantSubjects, ownGroupsOf } from './repo-role-grants.ts';
import { linkedAdmins } from './repo-sync.ts';
import type { RunEnv } from './run-env.ts';

/** More platform admins gone than this at once is a feed fault, not an owner's edit: report, revoke nothing. */
export const ADMIN_BREAKER = 5;

/** Most linked admin accounts one reconcile judges at once. */
const LINKED_ADMIN_CAP = 1000;

/**
 * People whose last sign-in was as platform admin and none of whose Polaris ID accounts is still in the admin
 * group: their admin sessions end. A person is judged by all their subjects, and a person already reported stays
 * out of the count until they sign in again (their `last_roles` then no longer names admin, which closes the
 * report).
 * An empty or missing group revokes nothing; more than a handful newly gone are reported, not revoked.
 */
export async function retireAdmins(
  env: RunEnv,
  admins: ReadonlySet<string>,
  groupSeen: boolean,
  open: readonly DriftRow[],
  groupName?: string,
): Promise<void> {
  await retireSessions(env, admins, groupSeen, open);
  await retireAdminGrants(env, admins, groupSeen, groupName);
}

async function retireSessions(
  env: RunEnv,
  admins: ReadonlySet<string>,
  groupSeen: boolean,
  open: readonly DriftRow[],
): Promise<void> {
  const { ctx } = env;
  const db = ctx.env.DB;
  if (!groupSeen || admins.size === 0) return;
  const linked = await linkedAdmins(db, LINKED_ADMIN_CAP + 1);
  // A truncated list would close reports of admins it left out: judge nothing rather than wrongly.
  if (linked.length > LINKED_ADMIN_CAP) {
    ctx.log.error('idp.reconcile.admins_truncated', { code: 'IDP_ADMINS_TRUNCATED' });
    return;
  }
  const byUser = new Map<string, string[]>();
  for (const a of linked) byUser.set(a.user_id, [...(byUser.get(a.user_id) ?? []), a.subject]);
  const stillAdmin = new Set(linked.map((a) => a.subject));
  const reported = new Set(open.filter((d) => d.kind === 'admin_changed').map((d) => d.subject));
  for (const subject of reported)
    if (!stillAdmin.has(subject))
      await resolveDrift(db, subject, 'console', 'admin_changed', 'signed_in', ctx.clock.now());
  const gone = [...byUser].filter(
    ([, subjects]) => !subjects.some((s) => admins.has(s) || reported.has(s)),
  );
  if (gone.length === 0) return;
  const storm = gone.length > ADMIN_BREAKER;
  if (storm)
    ctx.log.error('idp.reconcile.admin_breaker', { code: 'IDP_BREAKER', count: gone.length });
  for (const [userId, subjects] of gone) {
    const who: Who = { subject: subjects[0] ?? '', userId };
    // The admin group carries the console role, so the difference is filed under it. In a storm it is still
    // reported, so these people drop out of the next count; only the revoking waits for a person.
    await noteDrift(ctx, env.runId, who, 'console', 'admin_changed');
    if (!env.dry && !storm) await endSessions(ctx, who, 'admin', 'admin_removed');
  }
}

/**
 * Ends the `platform_admin` grant of everyone who holds one, none of whose Polaris ID accounts is in the admin
 * group, on a snapshot that positively holds the group (never a dry run, a failed read or an empty group). A holder
 * whose own recorded groups still name a configured admin group (an alias the snapshot does not hold) is not gone.
 * The last live grant is never ended and more than a handful at once are a feed fault: both are reported as a
 * difference and a stable error code. A person already reported is judged all the same. The person's own id is the revoker
 * (the table has no system actor); nothing here adds a grant back.
 */
async function retireAdminGrants(
  env: RunEnv,
  admins: ReadonlySet<string>,
  groupSeen: boolean,
  groupName: string | undefined,
): Promise<void> {
  const { ctx } = env;
  const db = ctx.env.DB;
  if (env.dry || !groupSeen || admins.size === 0) return;
  // The snapshot's group must be the one this Worker signs admins in by, or its members mean nothing here.
  if (
    groupName === undefined ||
    !configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_GROUP').includes(groupName)
  ) {
    ctx.log.error('idp.reconcile.admin_group_mismatch', { code: 'IDP_ADMIN_GROUP_MISMATCH' });
    return;
  }
  const held = await liveAdminGrantSubjects(db, LINKED_ADMIN_CAP + 1);
  if (held.length > LINKED_ADMIN_CAP) {
    ctx.log.error('idp.reconcile.admins_truncated', { code: 'IDP_ADMINS_TRUNCATED' });
    return;
  }
  const byUser = new Map<string, string[]>();
  for (const h of held) byUser.set(h.user_id, [...(byUser.get(h.user_id) ?? []), h.subject]);
  // Only another configured name counts: the snapshot is the truth for its own group, whatever the last sign-in said.
  const aliases = configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_GROUP').filter(
    (n) => n !== groupName,
  );
  const gone: [string, string[]][] = [];
  for (const [userId, subjects] of byUser) {
    if (subjects.some((s) => admins.has(s))) continue;
    if ((await ownGroupsOf(db, userId)).some((g) => aliases.includes(g))) continue;
    gone.push([userId, subjects]);
  }
  if (gone.length === 0) return;
  if (gone.length === byUser.size) {
    // The only holder is out of the group: keep the grant so someone can still sign in, and report it.
    const [only] = gone;
    if (byUser.size === 1 && only) {
      ctx.log.error('idp.reconcile.last_admin_grant', { code: 'IDP_LAST_ADMIN', userId: only[0] });
      await noteDrift(
        ctx,
        env.runId,
        { subject: only[1][0] ?? '', userId: only[0] },
        'console',
        'admin_changed',
      );
      return;
    }
    // No holder in the group at all reads as a bad snapshot, not as every holder leaving.
    ctx.log.error('idp.reconcile.admin_group_mismatch', { code: 'IDP_ADMIN_GROUP_MISMATCH' });
    return;
  }
  const storm = gone.length > ADMIN_BREAKER;
  if (storm)
    ctx.log.error('idp.reconcile.admin_breaker', { code: 'IDP_BREAKER', count: gone.length });
  for (const [userId, subjects] of gone) {
    const who: Who = { subject: subjects[0] ?? '', userId };
    if (storm) {
      await noteDrift(ctx, env.runId, who, 'console', 'admin_changed');
      continue;
    }
    const { ended } = await revokeAdmin(
      ctx,
      { job: 'idp-sync' },
      { userId, by: userId, unlessLast: false },
    );
    await markUserDirty(ctx.env.DB, userId);
    await endSessions(ctx, who, 'admin', 'idp_removed');
    if (ended) await auditEffect(ctx, 'idp.platform_admin_ended', who, { reason: 'idp_removed' });
  }
}
