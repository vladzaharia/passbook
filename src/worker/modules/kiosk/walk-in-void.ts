import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { SYSTEM } from '../passes/identity-move-revoke.ts';
import { getIdempotencyKey } from '../passes/repo-ops.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { setPassStatus } from '../passes/service-status.ts';
import {
  acceptanceCount,
  claimVoid,
  closeCheck,
  dueChecks,
  hasOkScan,
  hasVoidAudit,
  orgsWithDueChecks,
  recordAttempt,
  type WalkInCheck,
} from './repo-walk-in-checks.ts';

/** Time the walk-in request has to store its acceptances before the sweep treats them as lost. */
export const WALK_IN_GRACE_MS = 10 * 60_000;
/** A check this old is still voided, with its own log code: the sweep was down. */
const LATE_MS = 24 * 3_600_000;
const MAX_ORGS = 25;
const ORG_BATCH = 5;
export const MAX_VOID_ATTEMPTS = 3;

/**
 * Per minute: a kiosk walk-in whose check is still open past the grace, with fewer acceptances than the check
 * required at issue, is voided once by the system with an audit row, and the check closes. A pass the desk
 * admitted, or that is already gone, closes untouched. A void that keeps failing closes after three tries, so it
 * never blocks the queue. Bounded per org and per run; reads no kiosk settings.
 */
export async function sweepUnacceptedWalkIns(ctx: ServiceContext): Promise<void> {
  const before = ctx.clock.now() - WALK_IN_GRACE_MS;
  let orgs: string[];
  try {
    orgs = await orgsWithDueChecks(ctx.env.DB, { before, limit: MAX_ORGS });
  } catch (error) {
    ctx.log.error('kiosk.walk_in_void.failed', {
      code: 'KIOSK_WALK_IN_VOID_FAILED',
      cause: error instanceof Error ? error.name : 'unknown',
    });
    return;
  }
  for (const orgId of orgs) {
    try {
      for (const check of await dueChecks(ctx.env.DB, { orgId, before, limit: ORG_BATCH }))
        await settleCounted(ctx, check);
    } catch (error) {
      ctx.log.error('kiosk.walk_in_void.failed', {
        orgId,
        code: 'KIOSK_WALK_IN_VOID_FAILED',
        cause: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
}

/** Any throw in `settle` counts an attempt, so a check that keeps failing closes and one check never stalls the rest. */
async function settleCounted(ctx: ServiceContext, check: WalkInCheck): Promise<void> {
  try {
    await settle(ctx, check);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'UNKNOWN';
    const attempts = await recordAttempt(ctx.env.DB, { id: check.id, orgId: check.orgId, code });
    ctx.log.error('kiosk.walk_in_void.failed', {
      orgId: check.orgId,
      code: 'KIOSK_WALK_IN_VOID_FAILED',
      cause: error instanceof Error ? error.name : 'unknown',
      reason: code,
      attempts,
    });
    if (attempts >= MAX_VOID_ATTEMPTS)
      await closeCheck(ctx.env.DB, {
        id: check.id,
        orgId: check.orgId,
        reason: 'failed',
        at: ctx.clock.now(),
      });
  }
}

async function settle(ctx: ServiceContext, check: WalkInCheck): Promise<void> {
  const db = ctx.env.DB;
  const { orgId } = check;
  const close = (reason: Parameters<typeof closeCheck>[1]['reason'], passId?: string) =>
    closeCheck(db, { id: check.id, orgId, reason, at: ctx.clock.now(), passId });
  const claim = await getIdempotencyKey(
    db,
    orgId,
    `kiosk:${check.scannerId}:${check.idempotencyKey}`,
  );
  const pass = claim?.resourceId ? await getPass(db, claim.resourceId, orgId) : null;
  if (!pass) return close('no_pass');
  // A check already claimed ('voiding') by an earlier run that failed to void goes straight to the void.
  const claimed = check.claimed;
  if (!claimed && (await acceptanceCount(db, orgId, pass.id)) >= check.required)
    return close('complete', pass.id);
  if (claimed && pass.status === 'voided') {
    // An earlier run voided it and crashed before closing: finish, and write the audit row if it is missing.
    await close('voided', pass.id);
    if (!(await hasVoidAudit(db, orgId, pass.id))) await auditVoid(ctx, check, pass.id);
    return;
  }
  if (pass.status !== 'active' || pass.removedAt !== null || pass.deletedAt !== null)
    return close('inactive', pass.id);
  // Also on a retry: the desk may have admitted the guest since the claim.
  if (await hasOkScan(db, orgId, pass.id)) {
    ctx.log.warn('kiosk.walk_in_void.admitted', {
      orgId,
      code: 'KIOSK_WALK_IN_UNACCEPTED_ADMITTED',
    });
    return close('desk_admitted', pass.id);
  }
  // The claim fences the void: the walk-in's acceptances are refused once the check is closed as 'voiding'.
  if (
    !claimed &&
    !(await claimVoid(db, {
      id: check.id,
      orgId,
      passId: pass.id,
      required: check.required,
      at: ctx.clock.now(),
    }))
  )
    return;
  if (ctx.clock.now() - check.createdAt > LATE_MS)
    ctx.log.warn('kiosk.walk_in_void.late', { orgId, code: 'KIOSK_WALK_IN_VOID_LATE' });
  try {
    await setPassStatus(ctx, SYSTEM, pass.id, 'voided', orgId);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'UNKNOWN';
    const attempts = await recordAttempt(db, { id: check.id, orgId, code });
    ctx.log.error('kiosk.walk_in_void.failed', {
      orgId,
      code: 'KIOSK_WALK_IN_VOID_FAILED',
      cause: error instanceof Error ? error.name : 'unknown',
      reason: code,
      attempts,
    });
    if (attempts >= MAX_VOID_ATTEMPTS) await close('failed', pass.id);
    return;
  }
  await close('voided', pass.id);
  ctx.log.warn('kiosk.walk_in_voided', { orgId, code: 'KIOSK_WALK_IN_UNACCEPTED' });
  await auditVoid(ctx, check, pass.id);
}

async function auditVoid(ctx: ServiceContext, check: WalkInCheck, passId: string): Promise<void> {
  const { orgId } = check;
  try {
    await recordAudit(ctx, {
      orgId,
      actorType: 'system',
      actorId: null,
      action: 'kiosk.walk_in_void',
      targetType: 'pass',
      targetId: passId,
      detail: { reason: 'acceptances_missing', required: check.required },
    });
  } catch (error) {
    ctx.log.error('kiosk.walk_in_void.audit_failed', {
      orgId,
      code: 'KIOSK_WALK_IN_VOID_AUDIT_FAILED',
      cause: error instanceof Error ? error.name : 'unknown',
    });
  }
}
