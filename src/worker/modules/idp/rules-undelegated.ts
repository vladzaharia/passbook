import { batch } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { idpClient } from './client.ts';
import { endRuleStmt, liveRulesOfGroup } from './repo-group-rules.ts';

/**
 * Ends every live org rule on an adopted group the owner no longer lists as delegable, so withdrawing the flag
 * also stops the feed: the rule's members leave at the next drain and new signup tokens stop carrying the group.
 * Each rule is ended as its creator (the column names a user) with a system audit row. A binding error throws.
 */
export async function endUndelegatedRules(ctx: ServiceContext): Promise<number> {
  const db = ctx.env.DB;
  const closed = (await idpClient(ctx.env, ctx.log).groups()).filter(
    (g) => g.kind === 'adopted' && g.delegable !== true,
  );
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
