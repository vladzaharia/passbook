import type { SqlValue } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { PinDecision } from './approval-pin.ts';
import type { ScanActor } from './guard.ts';
import type { Responder } from './help-claim.ts';
import type { NetworkedLevel } from './help-level.ts';
import type { HelpRow } from './repo-help.ts';

/** Approvals and denials are audited in the decision's own batch; ids only, never a name or a pass value. */
export function auditFor(
  ctx: ServiceContext,
  actor: ScanActor,
  row: HelpRow,
  outcome: 'approved' | 'denied',
  who: Responder,
  epoch: number | null,
  denyReason: string | null,
  decision: PinDecision | null,
  level: NetworkedLevel | null,
) {
  const factor = who.userId
    ? 'polaris'
    : actor.scanner?.staffVia === 'badge'
      ? 'badge'
      : 'staff-pin';
  const held = level ? { level: level.have, factor } : {};
  return (applied: { sql: string; params: SqlValue[] }) => [
    auditStmtWhere(
      ctx.env.DB,
      ctx,
      {
        orgId: row.org_id,
        actorType: actor.actor.type,
        actorId: actor.actor.id,
        action: outcome === 'approved' ? 'scan.help.approved' : 'scan.help.denied',
        targetType: 'scan_help_request',
        targetId: row.id,
        detail: {
          topic: row.topic,
          needs: row.needs,
          requesterScannerId: row.requester_scanner_id,
          actionId: row.action_id,
          staffId: who.staffId,
          userId: who.userId,
          authEpoch: epoch,
          via: 'remote',
          ...held,
          ...(decision ?? {}),
          ...(denyReason ? { denyReason } : {}),
        },
      },
      applied.sql,
      applied.params,
    ),
    // The decision as one row of its own, the same shape an on-device decision writes.
    auditStmtWhere(
      ctx.env.DB,
      ctx,
      {
        orgId: row.org_id,
        actorType: actor.actor.type,
        actorId: actor.actor.id,
        action: 'scan.approval.decided',
        targetType: 'scan_help_request',
        targetId: row.id,
        detail: {
          pinMode: decision?.pinMode ?? null,
          pinEntered: decision?.pinEntered ?? false,
          via: 'remote',
          ...held,
          outcome,
          requesterScannerId: row.requester_scanner_id,
          approverScannerId: who.scannerId,
          tappedByStaffId: who.staffId,
          approveAsStaffId: null,
        },
      },
      applied.sql,
      applied.params,
    ),
  ];
}
