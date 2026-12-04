import { batch } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { idpClient } from './client.ts';
import { type Desired, desiredState, type Reason } from './desired.ts';
import { idpCodeOf } from './errors.ts';
import { endRuleStmt, liveRuleGroupKeys, liveRulesOfGroup } from './repo-group-rules.ts';
import { groupByKey } from './repo-groups.ts';
import type { RunEnv } from './run-env.ts';
import type { Target } from './types.ts';

/**
 * Ends every live org rule on a group org rules may no longer feed: an adopted group the owner does not list as
 * delegable, or a group the binding no longer lists that PassBook did not record as custom (removed from
 * `ADOPT_GROUPS`). Withdrawing the flag so stops the feed: the rule's members leave at the next drain and new signup
 * tokens stop carrying the group. Each rule is ended as its creator (the column names a user) with a system audit
 * row. Reads the binding's listing only when a live rule exists. A binding error throws, or with `lenient` is logged
 * and the result is `null` ("unknown"): the caller must not trust adopted groups then.
 */
export async function endUndelegatedRules(
  ctx: ServiceContext,
  opts: { lenient?: boolean } = {},
): Promise<number | null> {
  const db = ctx.env.DB;
  const withRules = await liveRuleGroupKeys(db);
  if (withRules.length === 0) return 0;
  let listing: Awaited<ReturnType<ReturnType<typeof idpClient>['groups']>>;
  try {
    listing = await idpClient(ctx.env, ctx.log).groups();
  } catch (error) {
    if (!opts.lenient) throw error;
    ctx.log.warn('idp.rules_sweep_skipped', {
      code: 'IDP_RULES_SWEEP_FAILED',
      cause: idpCodeOf(error),
    });
    return null;
  }
  const closed: { key: string; name: string | null }[] = [];
  for (const key of withRules) {
    const listed = listing.find((g) => g.key === key);
    if (listed) {
      if (listed.kind === 'adopted' && listed.delegable !== true)
        closed.push({ key, name: listed.name });
    } else if ((await groupByKey(db, key))?.kind !== 'custom') closed.push({ key, name: null });
  }
  let ended = 0;
  for (const g of closed) {
    for (const rule of await liveRulesOfGroup(db, g.key)) {
      await batch(db, [
        endRuleStmt(db, rule.id, rule.created_by, ctx.clock.now()),
        auditStmt(db, ctx, {
          actorType: 'system',
          action: 'idp.group_rule',
          targetType: 'idp_group',
          targetId: g.key,
          detail: { op: 'end', ruleId: rule.id, orgId: rule.org_id, polarisGroup: g.name },
        }),
      ]);
      ctx.log.warn('idp.group_rule', { key: g.key, op: 'end', code: 'IDP_GROUP_NOT_DELEGABLE' });
      ended += 1;
    }
  }
  return ended;
}

const ruleDerived = (r: Reason) =>
  r.kind === 'org_rule' || (r.kind === 'claim' && r.via === 'org_rule');

/**
 * Adopted group targets the drain may only add once the delegable sweep has run: those wanted by live org rules,
 * directly or through an invitation's roles, and nothing else. Custom groups and groups with a member, platform
 * invitation or other reason are never held. The sweep runs once per drain run (memoised on `env`); while it
 * fails, `held` lists the targets to skip. A sweep that ended rules returns a fresh `desired`.
 */
export async function heldRuleTargets(
  env: RunEnv,
  subject: string,
  desired: Desired,
): Promise<{ desired: Desired; held: Target[] }> {
  const { ctx } = env;
  if (env.dry) return { desired, held: [] };
  const db = ctx.env.DB;
  const pending: Target[] = [];
  for (const [target, reasons] of desired.targets) {
    if (!target.startsWith('g:') || !reasons.every(ruleDerived)) continue;
    if ((await groupByKey(db, target.slice(2)))?.kind === 'adopted') pending.push(target);
  }
  if (pending.length === 0) return { desired, held: [] };
  env.sweep ??= endUndelegatedRules(ctx, { lenient: true });
  const ended = await env.sweep;
  if (ended === null) {
    if (!env.heldLogged) {
      env.heldLogged = true;
      ctx.log.error('idp.drain.adds_held', {
        code: 'IDP_RULES_SWEEP_FAILED',
        held: pending.length,
        cause: 'listing_unavailable',
      });
    }
    return { desired, held: pending };
  }
  return {
    desired: ended > 0 ? await desiredState(db, subject, ctx.clock.now()) : desired,
    held: [],
  };
}
