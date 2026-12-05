import { bump, read } from '../../platform/counters.ts';
import { idpCodeOf } from './errors.ts';
import { markGroup, owedRemovals } from './repo-platform-admin.ts';
import { type RunEnv, rpcCtx } from './run-env.ts';

const RETRY_MS = 600_000;
const LATER = new Set(['IDP_FROZEN', 'IDP_BUDGET', 'IDP_BREAKER']);

const refusedKey = (id: string) => `idp.admin_removal_refused:${id}`;

/** Whether a revoked admin owes a removal the drain can still try (a refused one stays `pending`, untried). */
export async function adminRemovalOwed(db: D1Database): Promise<boolean> {
  for (const row of await owedRemovals(db, 20))
    if ((await read(db, refusedKey(row.id), 0)) === 0) return true;
  return false;
}

/**
 * Takes a revoked platform admin out of the Polaris ID group when the removal at revoke time failed. One removal a
 * run (the binding allows one a minute), each grant tried once in ten minutes. A freeze, a spent budget or a breaker
 * leaves it for a later run; the member list shows the person as `pending` until it is done.
 */
export async function adminRemovalStep(env: RunEnv): Promise<void> {
  const { ctx, rpc } = env;
  if (env.dry || env.members !== true) return;
  const db = ctx.env.DB;
  const rows = await owedRemovals(db, 20);
  const now = ctx.clock.now();
  const window = Math.floor(now / RETRY_MS) * RETRY_MS;
  for (const row of rows) {
    if ((await read(db, refusedKey(row.id), 0)) > 0) continue;
    if ((await bump(db, `idp.admin_removal:${row.id}`, window)) > 1) continue;
    const subjects = rows.filter((r) => r.id === row.id).map((r) => r.subject);
    try {
      for (const subject of subjects) {
        const result = await rpc.setProtectedMember(
          subject,
          'platform_admin',
          false,
          rpcCtx(env, 'admin_removal', 'platform_admin_remove'),
        );
        if (result.dryRun) return;
      }
      await markGroup(db, row.id, 'removed');
    } catch (error) {
      const code = idpCodeOf(error) ?? 'IDP_UNAVAILABLE';
      if (code === 'IDP_REFUSED') {
        // A permanent refusal: stop retrying, and the person stays `pending` for an owner to settle.
        await bump(db, refusedKey(row.id), 0);
        ctx.log.error('idp.admin_removal_refused', { code, userId: row.user_id });
        return;
      }
      if (LATER.has(code)) ctx.log.info('idp.admin_removal_later', { code, userId: row.user_id });
      else ctx.log.warn('idp.admin_removal_failed', { code, userId: row.user_id });
    }
    return;
  }
}
