import type { Grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantCheck, tenantSql } from '../../platform/authority-cond.ts';
import { writePart } from '../../platform/authority-include.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import type { ProfileOverrideAuthority } from '../scan/repo-profile-override.ts';
import { profileManagerChecks } from '../scan/repo-profile-override-authority.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';

type Choice =
  | { action: 'skip'; purpose: 'org_mode.scan.profile_desk_skip' }
  | { action: 'reset'; purpose: 'org_mode.scan.profile_desk_reset' }
  | { action: 'card'; purpose: 'org_mode.scan.card_save' | 'org_mode.scan.card_view' };

/** Return the authority check to commit in the same D1 batch, before the case is consumed. */
export function spendManagerApproval(
  ctx: ServiceContext,
  actor: ScanActor,
  g: Grant,
  now: number,
  input: Choice & {
    manager: ProfileOverrideAuthority;
    passId: string;
    caseId: string;
    presentationId: string;
  },
) {
  const permissionColumn =
    input.action === 'card' ? 'may_card' : input.action === 'skip' ? 'may_skip' : 'may_reset';
  const guard = scanWriteGrant(ctx, actor, {
    purpose: input.purpose,
    now,
    target: input.passId,
    checks: [
      ...profileManagerChecks(actor, input.manager, now, input.caseId),
      exactlyOne(
        'profile_desk_permissions',
        {
          staff_id: input.manager.managerId,
          may_open: 1,
          [permissionColumn]: 1,
          revision: input.manager.managerPermissionRevision,
        },
        undefined,
        'staff',
      ),
      tenantCheck(
        'staff',
        `EXISTS(SELECT 1 FROM profile_override_approvals v
          WHERE v.org_id={org} AND v.mode={mode} AND v.override_id=? AND v.case_id=? AND v.presentation_id=? AND v.state='opened'
            AND EXISTS(SELECT 1 FROM json_each(v.allowed_actions) WHERE value=?)
            AND EXISTS(SELECT 1 FROM json_each(v.manager_actions) WHERE value=?))`,
        [input.manager.overrideId, input.caseId, input.presentationId, input.action, input.action],
      ),
    ],
  });
  g.update('profile_override_approvals', {
    where: {
      override_id: input.manager.overrideId,
      pass_id: input.passId,
      state: 'opened',
      case_id: input.caseId,
      presentation_id: input.presentationId,
    },
    set: { state: 'used', used_at: now },
    require: 'one',
  });
  g.include(
    writePart(
      `UPDATE scan_overrides SET state='used',used_at=? WHERE id=? AND org_id={org} AND mode={mode} AND state='granted' AND {grant} RETURNING id`,
      [now, input.manager.overrideId],
    ),
  );
  g.assert('stale', [
    tenantSql(
      "EXISTS(SELECT 1 FROM scan_overrides o WHERE o.org_id={org} AND o.mode={mode} AND o.id=? AND o.state='used' AND o.used_at=?)",
      [input.manager.overrideId, now],
    ),
  ]);
  return guard;
}
