import { rowIs } from '../../platform/authority-checks.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { currentReview, type Review } from './repo-profile-checks.ts';
import { scanEpochsOf } from './scan-epochs.ts';
import { scanWriteGrant } from './scan-write-grant.ts';

export function customerHold(db: D1Database, actor: ScanActor, requestId: string, now: number) {
  return first(
    db,
    `SELECT 1 FROM profile_customer_stops WHERE org_id=? AND mode=? AND request_id=? AND hold_until>? LIMIT 1`,
    [actor.orgId, actor.mode, requestId, now],
  );
}
export function returnState(db: D1Database, actor: ScanActor, id: string) {
  return first<{ locatorHash: string; revision: number }>(
    db,
    `SELECT locator_hash AS locatorHash,request_revision AS revision
 FROM profile_customer_returns WHERE org_id=? AND mode=? AND id=?`,
    [actor.orgId, actor.mode, id],
  );
}
export function priorStop(db: D1Database, actor: ScanActor, id: string) {
  return first<{ operation: string }>(
    db,
    `SELECT operation FROM profile_customer_stops WHERE org_id=? AND mode=? AND id=?`,
    [actor.orgId, actor.mode, id],
  );
}

export async function writeCustomerAction(
  ctx: ServiceContext,
  actor: ScanActor,
  row: Review,
  attempt: { id: string; digest: string; state: string },
  command: { operation: 'handoff'; hash: string } | { operation: 'cancel' | 'decline' },
) {
  const now = ctx.clock.now();
  const isReturn = command.operation === 'handoff';
  const table = isReturn ? 'profile_customer_returns' : 'profile_customer_stops';
  const g = scanWriteGrant(ctx, actor, {
    purpose: 'org_mode.scan.profile_customer',
    target: row.passId,
    now,
    tables: [table],
    checks: [
      currentReview(row),
      rowIs('profile_review_attempts', attempt.id, {
        pass_id: row.passId,
        request_id: row.requestId,
        state: attempt.state,
        actor_digest: attempt.digest,
      }),
    ],
  });
  const columns = ['id', 'pass_id', 'request_id', 'request_revision', 'created_at'];
  const values = [attempt.id, row.passId, row.requestId, row.requestRevision, now];
  if (command.operation === 'handoff') {
    const epochs = scanEpochsOf(actor);
    g.insertSelect(
      'profile_customer_returns',
      [
        ...columns,
        'locator_hash',
        'scanner_epoch',
        'config_epoch',
        'session_epoch',
        'staff_id',
        'staff_since',
        'staff_epoch',
      ],
      [
        ...values,
        command.hash,
        epochs?.scanner?.credential,
        epochs?.scanner?.config,
        epochs?.session?.config,
        actor.staff?.id ?? null,
        actor.scanner?.staffSince ?? null,
        epochs?.staff?.auth ?? null,
      ],
    );
  } else {
    g.insertSelect(
      'profile_customer_stops',
      [...columns, 'operation', 'hold_until'],
      [...values, command.operation, now + (command.operation === 'decline' ? 900000 : 0)],
    );
  }
  await g.commit();
}
