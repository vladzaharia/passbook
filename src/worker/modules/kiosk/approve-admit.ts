import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { ScanActor } from '../scan/guard.ts';
import { spendApprovalGrant } from '../scan/kiosk-approval-grant.ts';
import { refundKioskBudget } from '../scan/kiosk-badge-budget.ts';
import { approvalGrantLive } from '../scan/repo-badge-approval.ts';
import type { BadgeChallengeRow } from '../scan/repo-badge-challenges.ts';
import type { approverOf, scannerOf } from './approve-checks.ts';
import { noNewerKioskScan } from './repo-approve.ts';
import type { LastRefusal } from './repo-staff-menu.ts';
import { admitPass } from './staff-menu.ts';

/**
 * Admits the refused pass and spends the approval grant in the same commit. The gate waits for the
 * grant to be live and the refusal to be the kiosk's newest scan; a failed admit refunds the budget.
 */
export async function admitOnGrant(
  ctx: ServiceContext,
  actor: ScanActor,
  i: {
    scanner: ReturnType<typeof scannerOf>;
    staff: Awaited<ReturnType<typeof approverOf>>;
    row: BadgeChallengeRow;
    refusal: LastRefusal;
    approver: NonNullable<Parameters<typeof admitPass>[1]>;
    pinned: boolean;
    refund: Parameters<typeof refundKioskBudget>[3];
  },
): Promise<Awaited<ReturnType<typeof admitPass>>> {
  const { scanner, staff, row, refusal, pinned } = i;
  const now = ctx.clock.now();
  const audit = {
    orgId: actor.orgId,
    actorType: 'scanner' as const,
    actorId: scanner.id,
    action: 'scan.kiosk.admit',
    targetType: 'scanner',
    targetId: scanner.id,
    detail: {
      scannerId: scanner.id,
      staffId: staff.id,
      via: 'badge_approval',
      passes: 1,
      admitted: 1,
      factor: row.factor,
      level: pinned ? 'personal_pin' : 'badge',
      refusalScanId: refusal.id,
    },
  };
  let admit: Awaited<ReturnType<typeof admitPass>> = { ok: false, reason: null };
  try {
    admit = await admitPass(
      ctx,
      i.approver,
      refusal.passId,
      refusal.id,
      (g, scanId, won) => {
        // The grant is spent in this batch, only if this scan holds the gate: a loss leaves it usable.
        won.push(spendApprovalGrant(g, row, refusal, now, scanId));
        grantedAudit(g, ctx, audit, won);
      },
      ['scan_badge_challenges'],
      // The gate waits for the grant to be live and the refusal to be the kiosk's newest scan (at, id).
      [approvalGrantLive(row, refusal, now), noNewerKioskScan(scanner.id, refusal)],
    );
  } finally {
    if (!admit.ok) await refundKioskBudget(ctx, actor, scanner, i.refund);
  }
  return admit;
}
