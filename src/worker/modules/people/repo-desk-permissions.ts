import { exactlyOne } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { adminGrant } from '../scan/repo-admin-grant.ts';
import type { StaffAuthority } from '../scan/staff-admin.ts';

export function readDeskPermissions(db: D1Database, orgId: string, staffId: string) {
  return first<{
    mayOpen: number;
    mayReset: number;
    maySkip: number;
    mayCard: number;
    revision: number;
  }>(
    db,
    `SELECT may_open AS mayOpen,may_reset AS mayReset,may_skip AS maySkip,may_card AS mayCard,revision FROM profile_desk_permissions WHERE org_id=? AND mode='test' AND staff_id=?`,
    [orgId, staffId],
  );
}
export async function setDeskPermissions(
  ctx: ServiceContext,
  authority: StaffAuthority,
  staffId: string,
  input: {
    mayOpen: boolean;
    mayReset: boolean;
    maySkip: boolean;
    mayCard?: boolean | undefined;
    revision: number;
  },
) {
  const g = adminGrant(
    ctx,
    'org_mode.scan.profile_desk_permissions',
    authority.userId,
    authority,
    authority.orgId,
    [
      exactlyOne('scan_staff', { id: staffId, disabled_at: null }, undefined, 'staff'),
      tenantCheck(
        'stale',
        input.revision === 0
          ? `NOT EXISTS(SELECT 1 FROM profile_desk_permissions p WHERE p.org_id={org} AND p.mode={mode} AND p.staff_id=?)`
          : `EXISTS(SELECT 1 FROM profile_desk_permissions p WHERE p.org_id={org} AND p.mode={mode} AND p.staff_id=? AND p.revision=?)`,
        input.revision === 0 ? [staffId] : [staffId, input.revision],
      ),
    ],
    { stale: 'PROFILE_DESK_CHANGED' },
    staffId,
    ['profile_desk_permissions'],
  );
  if (input.revision === 0)
    g.insertSelect(
      'profile_desk_permissions',
      ['staff_id', 'may_open', 'may_reset', 'may_skip', 'may_card', 'revision'],
      [staffId, +input.mayOpen, +input.mayReset, +input.maySkip, +!!input.mayCard, 1],
    );
  else
    g.update('profile_desk_permissions', {
      where: { staff_id: staffId, revision: input.revision },
      set: {
        may_open: +input.mayOpen,
        may_reset: +input.mayReset,
        may_skip: +input.maySkip,
        may_card: +!!input.mayCard,
      },
      inc: ['revision'],
      require: 'one',
    });
  g.audit({
    at: ctx.clock.now(),
    orgId: authority.orgId,
    actorType: 'user',
    actorId: authority.userId,
    action: 'scan.profile_desk.permissions',
    targetType: 'scan_staff',
    targetId: staffId,
    requestId: ctx.requestId,
    ipPrefix: null,
    detail: null,
  });
  await g.commit();
  return { ...input, revision: input.revision + 1 };
}
