import { exactlyOne } from '../../platform/authority-checks.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { KioskManagerProof } from '../kiosk/profile-manager-proof.ts';
import type { ScanActor } from '../scan/actor.ts';
import { scanAuditActor, scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { DeskPermission } from './repo-desk-challenge.ts';

export function deskCancelReceipt(db: D1Database, actor: ScanActor, operationKey: string) {
  return first<{ requestDigest: string; revision: number; caseId: string }>(
    db,
    `SELECT request_digest AS requestDigest,case_revision AS revision,case_id AS caseId FROM profile_desk_events
    WHERE org_id=? AND mode=? AND scanner_id=? AND session_id=? AND staff_id=? AND operation_key=? AND action='cancel'`,
    [
      actor.orgId,
      actor.mode,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      operationKey,
    ],
  );
}
export function deskCaseForCancel(
  db: D1Database,
  actor: ScanActor,
  caseId: string,
  presentationId: string,
  digest: string,
) {
  return first<{ passId: string; revision: number }>(
    db,
    `SELECT c.pass_id AS passId,c.revision FROM profile_desk_cases c
    JOIN profile_desk_presentations p ON p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id AND p.case_id=c.id
    WHERE c.org_id=? AND c.mode=? AND c.id=? AND p.id=? AND c.scanner_id=? AND c.session_id=? AND c.staff_id=?
      AND c.actor_digest=? AND c.state='open' AND p.consumed_at IS NULL`,
    [
      actor.orgId,
      actor.mode,
      caseId,
      presentationId,
      actor.scanner?.id,
      actor.scanningSession?.id,
      actor.staff?.id,
      digest,
    ],
  );
}
export async function cancelDeskCaseWrite(
  ctx: ServiceContext,
  actor: ScanActor,
  permission: DeskPermission,
  scope: {
    passId: string;
    caseId: string;
    presentationId: string;
    revision: number;
    operationKey: string;
    requestDigest: string;
    actorDigest: string;
    kiosk?: KioskManagerProof;
  },
) {
  const scanner = actor.scanner;
  const session = actor.scanningSession;
  const staff = actor.staff;
  if (!scanner || !session || !staff) throw new Error('A staff scanner is required.');
  const now = ctx.clock.now();
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_desk_cancel',
    now,
    target: scope.passId,
    tables: ['profile_desk_cases', 'profile_desk_presentations', 'profile_desk_events'],
    checks: [
      ...(scope.kiosk?.bindingChecks ?? []),
      exactlyOne(
        'profile_desk_permissions',
        { staff_id: staff.id, may_open: 1, revision: permission.revision },
        undefined,
        'staff',
      ),
      exactlyOne(
        'profile_desk_cases',
        {
          id: scope.caseId,
          pass_id: scope.passId,
          scanner_id: scanner.id,
          session_id: session.id,
          staff_id: staff.id,
          actor_digest: scope.actorDigest,
          state: 'open',
          revision: scope.revision,
        },
        undefined,
        'stale',
      ),
    ],
  });
  g.update('profile_desk_presentations', {
    where: {
      id: scope.presentationId,
      pass_id: scope.passId,
      case_id: scope.caseId,
      consumed_at: null,
    },
    set: { consumed_at: now },
    require: 'one',
  });
  g.update('profile_desk_cases', {
    where: { id: scope.caseId, pass_id: scope.passId, state: 'open', revision: scope.revision },
    set: { state: 'cancelled' },
    inc: ['revision'],
    require: 'one',
  });
  g.insertSelect(
    'profile_desk_events',
    [
      'id',
      'pass_id',
      'case_id',
      'scanner_id',
      'session_id',
      'staff_id',
      'actor_digest',
      'operation_key',
      'request_digest',
      'action',
      'case_revision',
      'created_at',
    ],
    [
      ctx.ids.id(),
      scope.passId,
      scope.caseId,
      scanner.id,
      session.id,
      staff.id,
      scope.actorDigest,
      scope.operationKey,
      scope.requestDigest,
      'cancel',
      scope.revision + 1,
      now,
    ],
  );
  g.add(
    grantedAudit(g, ctx, {
      orgId: actor.orgId,
      ...scanAuditActor(actor),
      action: 'scan.profile_desk.cancelled',
      targetType: 'profile_desk_case',
      targetId: scope.caseId,
      detail: { staffId: staff.id },
    }),
  );
  await g.commit();
  return { caseId: scope.caseId, state: 'cancelled' as const, revision: scope.revision + 1 };
}
