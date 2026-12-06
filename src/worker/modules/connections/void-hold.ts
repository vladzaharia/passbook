import type { VoidHoldAction } from '../../../shared/contracts/connections-void-hold.ts';
import { connectors } from '../../connectors/registry.ts';
import type { Actor } from '../../platform/context.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor, recordAudit } from '../audit/service.ts';
import { patchConnection } from './repo.ts';
import { resolveVoidHold } from './repo-void-hold.ts';
import { requireConnection } from './service-shared.ts';
import { VOID_CONFIRM_MS } from './sync-void-guard.ts';

/** A snapshot listing stopped at its removals: `c1:gone:<after>:<hash>[:<check>]`. */
const GONE_CURSOR = /^c1:gone:[^:]*:([^:]+)(:[gs])?$/;

/** An admin's answer to a held sync: let the voids through for an hour, or drop the hold. */
export async function resolveHeldVoids(
  ctx: ServiceContext,
  actor: Actor,
  connectionId: string,
  action: VoidHoldAction['action'],
): Promise<void> {
  const conn = await requireConnection(ctx, connectionId);
  const until = action === 'confirm' ? ctx.clock.now() + VOID_CONFIRM_MS : null;
  if (!(await resolveVoidHold(ctx.env.DB, conn.orgId, conn.id, until))) {
    throw new NotFoundError('No held voids on this connection.', 'VOID_HOLD_NOT_FOUND');
  }
  await recordAudit(ctx, {
    orgId: conn.orgId,
    ...auditActor(actor),
    action: action === 'confirm' ? 'connection.void_hold_confirm' : 'connection.void_hold_discard',
    targetType: 'connection',
    targetId: conn.id,
  });
  // Without this the next poll lists the same removals again and holds again; a new sheet version is checked afresh.
  const gone = conn.cursor === null ? null : GONE_CURSOR.exec(conn.cursor);
  if (
    action === 'discard' &&
    gone &&
    connectors.get(conn.connectorType)?.capabilities.read?.missingFromSnapshot
  ) {
    const moved = await patchConnection(
      ctx,
      conn.id,
      { cursor: `c1:done::${gone[1]}${gone[2] ?? ''}` },
      { actor: { orgId: conn.orgId }, generation: conn.generation },
    );
    if (moved === 0)
      ctx.log.warn('connection.void_hold_cursor_not_moved', {
        connectionId: conn.id,
        orgId: conn.orgId,
        code: 'STALE_GENERATION',
      });
  }
}
