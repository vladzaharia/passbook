import type { z } from 'zod';
import type { Json } from '../../../shared/contracts/common.ts';
import type {
  ConflictDto,
  ConflictListQuerySchema,
} from '../../../shared/contracts/connections-conflicts.ts';
import type { UpstreamRecord } from '../../connectors/types.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { planInbound } from './conflicts-rules.ts';
import { applyMapping } from './mapping.ts';
import type { ConnectionRow } from './repo.ts';
import {
  conflictDto,
  getConflict,
  inboundLink,
  listConflicts,
  lockedFields,
  recordConflicts,
  resolveConflict,
} from './repo-conflicts.ts';
import type { SyncPass } from './repo-passes.ts';
import { auditActor, requireConnection } from './service-shared.ts';

/**
 * The mapped inbound fields of an existing pass, less what must not overwrite it: our own echo, a
 * field under a manual lock, and the losing side of a field changed on both. A refused field is
 * recorded as a conflict (one `connection.conflict` event each, from the row's insert trigger).
 */
export async function guardInbound(
  ctx: ServiceContext,
  conn: ConnectionRow,
  ref: string,
  pass: { id: string; personalization: SyncPass['personalization'] } | null,
  record: UpstreamRecord,
): Promise<Record<string, Json>> {
  const fields = applyMapping(conn.mapping, record);
  if (!pass) return fields;
  const db = ctx.env.DB;
  const link = await inboundLink(db, conn.orgId, conn.id, ref);
  const plan = await planInbound({
    mapping: conn.mapping,
    fields,
    personalization: pass.personalization as Record<string, Json>,
    lastPushedHash: link?.last_pushed_hash ?? null,
    locked: await lockedFields(db, conn.orgId, conn.id, pass.id),
  });
  if (plan.echoed.length > 0) {
    ctx.log.info('connection.echo_skipped', {
      connectionId: conn.id,
      orgId: conn.orgId,
      count: plan.echoed.length,
    });
  }
  if (plan.conflicts.length > 0) {
    await recordConflicts(
      db,
      {
        orgId: conn.orgId,
        connectionId: conn.id,
        passId: pass.id,
        object: link?.object_type ?? 'record',
      },
      plan.conflicts,
      () => ctx.ids.id(),
      ctx.clock.now(),
    );
  }
  return plan.keep;
}

export async function listConnectionConflicts(
  ctx: ServiceContext,
  connectionId: string,
  q: z.infer<typeof ConflictListQuerySchema>,
) {
  const conn = await requireConnection(ctx, connectionId);
  const rows = await listConflicts(
    ctx.env.DB,
    conn.orgId,
    connectionId,
    { state: q.status, after: q.cursor },
    q.limit + 1,
  );
  const page = rows.slice(0, q.limit);
  return {
    items: page.map(conflictDto),
    nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function resolveConnectionConflict(
  ctx: ServiceContext,
  actor: Actor,
  connectionId: string,
  conflictId: string,
  keep: 'platform' | 'external',
): Promise<ConflictDto> {
  const conn = await requireConnection(ctx, connectionId);
  const db = ctx.env.DB;
  const row = await getConflict(db, conn.orgId, connectionId, conflictId);
  if (!row) throw new NotFoundError('Conflict not found.', 'CONNECTION_CONFLICT_NOT_FOUND');
  if (row.state === 'resolved') {
    if (row.kept === keep) return conflictDto(row);
    throw new ConflictError('That conflict is already resolved.', 'CONNECTION_CONFLICT_RESOLVED');
  }
  if (await resolveConflict(db, row, keep, ctx.clock.now())) {
    await recordAudit(ctx, {
      orgId: conn.orgId,
      ...auditActor(actor),
      action: 'connection.conflict_resolve',
      targetType: 'connection',
      targetId: connectionId,
      detail: { conflictId, keep },
    });
  }
  const after = await getConflict(db, conn.orgId, connectionId, conflictId);
  if (!after) throw new NotFoundError('Conflict not found.', 'CONNECTION_CONFLICT_NOT_FOUND');
  return conflictDto(after);
}
