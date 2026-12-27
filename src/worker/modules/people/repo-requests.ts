import type { Grant } from '../../platform/authority.ts';
import { type Check, exactlyOne, rawCheck } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { RelationshipInput } from './relationship-types.ts';

interface PolicyRow {
  id: string;
  ask_at: 'when_added' | 'first_scan';
}

/** Prepare every request before the link; the grant rechecks that the pin set did not change. */
export async function prepareRelationshipRequests(
  ctx: ServiceContext,
  row: RelationshipInput,
): Promise<{ checks: Check[]; write: (grant: Grant) => void }> {
  const policies = await all<PolicyRow>(
    ctx.env.DB,
    `SELECT id, ask_at FROM pass_profile_policies
    WHERE org_id = ? AND mode = ? AND pass_id = ? ORDER BY id`,
    [row.orgId, row.mode, row.passId],
  );
  const planned = policies.map((policy) => ({ ...policy, requestId: ctx.ids.id() }));
  const checks: Check[] = [
    rawCheck('stale', '(SELECT COUNT(*) FROM pass_profile_policies p WHERE p.pass_id = ?) = ?', [
      row.passId,
      planned.length,
    ]),
    ...planned.map((policy) =>
      exactlyOne(
        'pass_profile_policies',
        { id: policy.id, pass_id: row.passId, ask_at: policy.ask_at },
        undefined,
        'stale',
      ),
    ),
  ];
  return {
    checks,
    write: (grant) => {
      for (const policy of planned) {
        grant.insertSelect(
          'profile_requests',
          [
            'id',
            'pass_policy_id',
            'relationship_id',
            'relationship_generation',
            'state',
            'revision',
            'created_at',
          ],
          [
            policy.requestId,
            policy.id,
            row.relationshipId,
            row.relationshipGeneration,
            policy.ask_at === 'when_added' ? 'pending' : 'upcoming',
            1,
            row.now,
          ],
          {
            from: {
              table: 'pass_profile_policies',
              where: { id: policy.id },
              copy: { pass_id: 'pass_id' },
            },
          },
        );
        grant.assert('stale', [exists('profile_requests', { id: policy.requestId })]);
      }
    },
  };
}
