import type { z } from 'zod';
import type { OpDto, OpListQuerySchema } from '../../../shared/contracts/connections-ops.ts';
import { connectors } from '../../connectors/registry.ts';
import type { AnyConnector } from '../../connectors/types.ts';
import type { Actor } from '../../platform/context.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { NewOutbound } from './repo.ts';
import { getOutbound, newestSeq, setOutbound } from './repo-ops.ts';
import { getOp, listOps, type OpListRow, opTotals, reviveOp } from './repo-ops-queue.ts';
import { auditActor, requireConnection } from './service-shared.ts';

type Query = z.infer<typeof OpListQuerySchema>;

/** Outbound needs a connector that writes and maps events; deleting needs one that declares a delete. */
export function assertOutboundRules(
  def: AnyConnector | undefined,
  rules: { enabled?: boolean | undefined; deleteOnVoid?: boolean | undefined },
): void {
  const caps = def?.capabilities;
  if (rules.enabled && !(caps?.write && caps.outbound && def?.mapEvent))
    throw new ValidationError('This connector sends nothing upstream.', [
      { path: 'outbound', message: 'Not supported.' },
    ]);
  const deletes = Object.values(caps?.write?.objects ?? {}).some((ops) => ops.includes('delete'));
  if (rules.deleteOnVoid && !deletes)
    throw new ValidationError('This connector deletes no upstream record.', [
      { path: 'deleteOnVoid', message: 'Not supported.' },
    ]);
}

/** The outbound rules a create carries, or none; a turned-on one starts at the org's newest event. */
export async function createOutbound(
  ctx: ServiceContext,
  orgId: string,
  input: { outbound?: boolean | undefined; deleteOnVoid?: boolean | undefined },
): Promise<NewOutbound | undefined> {
  if (!input.outbound && !input.deleteOnVoid) return undefined;
  return {
    enabled: input.outbound === true,
    deleteOnVoid: input.deleteOnVoid === true,
    cursor: input.outbound ? await newestSeq(ctx.env.DB, orgId) : 0,
  };
}

const opNotFound = () => new NotFoundError('Operation not found.', 'CONNECTION_OP_NOT_FOUND');

export const opDto = (r: OpListRow): OpDto => ({
  id: r.id,
  connectionId: r.connection_id,
  passId: r.pass_id,
  objectType: r.object,
  kind: r.kind,
  externalId: r.external_id,
  state: r.state,
  attempts: r.attempts,
  dueAt: r.state === 'pending' ? r.next_at : null,
  lastErrorCode: r.last_error_code,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** The cursor is the last row's `event_seq:id`. */
function parseCursor(cursor: string | undefined): { seq: number; id: string } | undefined {
  if (cursor === undefined) return undefined;
  const at = cursor.indexOf(':');
  const seq = Number(cursor.slice(0, at));
  if (at < 1 || !Number.isInteger(seq) || at === cursor.length - 1)
    throw new ValidationError('The cursor is not valid.', [
      { path: 'cursor', message: 'Not a cursor from this list', code: 'custom' },
    ]);
  return { seq, id: cursor.slice(at + 1) };
}

export async function listConnectionOps(ctx: ServiceContext, connectionId: string, q: Query) {
  const conn = await requireConnection(ctx, connectionId);
  const rows = await listOps(
    ctx.env.DB,
    conn.orgId,
    connectionId,
    { state: q.status, after: parseCursor(q.cursor) },
    q.limit + 1,
  );
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: page.map(opDto),
    nextCursor: rows.length > q.limit && last ? `${last.event_seq}:${last.id}` : null,
  };
}

/** Puts a dead op back in its lane. A replay returns the op as it stands; a finished op is refused. */
export async function retryConnectionOp(
  ctx: ServiceContext,
  actor: Actor,
  connectionId: string,
  opId: string,
): Promise<OpDto> {
  const conn = await requireConnection(ctx, connectionId);
  const before = await getOp(ctx.env.DB, conn.orgId, connectionId, opId);
  if (!before) throw opNotFound();
  if (before.state === 'done')
    throw new ConflictError('That operation already finished.', 'CONNECTION_OP_DONE');
  const now = ctx.clock.now();
  if (await reviveOp(ctx.env.DB, conn.orgId, connectionId, opId, now)) {
    await recordAudit(ctx, {
      orgId: conn.orgId,
      ...auditActor(actor),
      action: 'connection.op_retry',
      targetType: 'connection',
      targetId: connectionId,
      detail: { opId },
    });
  }
  const after = await getOp(ctx.env.DB, conn.orgId, connectionId, opId);
  if (!after) throw opNotFound();
  return opDto(after);
}

export async function setConnectionOutbound(
  ctx: ServiceContext,
  actor: Actor,
  connectionId: string,
  enabled: boolean,
  deleteOnVoid?: boolean,
) {
  const conn = await requireConnection(ctx, connectionId);
  assertOutboundRules(connectors.get(conn.connectorType), { enabled, deleteOnVoid });
  const before = await getOutbound(ctx.env.DB, conn.orgId, connectionId);
  await setOutbound(ctx.env.DB, conn.orgId, connectionId, enabled, ctx.clock.now(), deleteOnVoid);
  const after = await getOutbound(ctx.env.DB, conn.orgId, connectionId);
  if ((before?.enabled === 1) !== enabled) {
    await recordAudit(ctx, {
      orgId: conn.orgId,
      ...auditActor(actor),
      action: 'connection.outbound',
      targetType: 'connection',
      targetId: connectionId,
      detail: { enabled },
    });
  }
  if ((before?.delete_on_void === 1) !== (after?.delete_on_void === 1)) {
    await recordAudit(ctx, {
      orgId: conn.orgId,
      ...auditActor(actor),
      action: 'connection.outbound',
      targetType: 'connection',
      targetId: connectionId,
      detail: { deleteOnVoid: after?.delete_on_void === 1 },
    });
  }
  return {
    enabled,
    deleteOnVoid: after?.delete_on_void === 1,
    ...(await opTotals(ctx.env.DB, conn.orgId, connectionId)),
  };
}

export async function getConnectionOutbound(ctx: ServiceContext, connectionId: string) {
  const conn = await requireConnection(ctx, connectionId);
  const row = await getOutbound(ctx.env.DB, conn.orgId, connectionId);
  return {
    enabled: row?.enabled === 1,
    deleteOnVoid: row?.delete_on_void === 1,
    ...(await opTotals(ctx.env.DB, conn.orgId, connectionId)),
  };
}
