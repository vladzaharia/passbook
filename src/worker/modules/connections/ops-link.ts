import type { WriteResult } from '../../connectors/types.ts';
import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { hashFields } from './conflicts-rules.ts';
import { insertLink } from './repo-links.ts';
import type { OpRow } from './repo-ops.ts';
import { markPushed, tombstoneLink } from './repo-ops-links.ts';

/** The write went through: the link follows it. Never throws; a failure is logged and the op still settles. */
export async function recordLink(
  ctx: ServiceContext,
  op: OpRow,
  result: WriteResult,
  own: boolean,
  now: number,
): Promise<boolean> {
  if (!op.pass_id) return true;
  try {
    if (result.status === 'ok' && op.kind === 'create') {
      if (!own) {
        await insertLink(
          ctx,
          { orgId: op.org_id },
          {
            id: ctx.ids.id(),
            org_id: op.org_id,
            connection_id: op.connection_id,
            object_type: op.object,
            external_id: result.externalId,
            local_id: op.pass_id,
            role: 'secondary',
            state: 'active',
            created_at: now,
            updated_at: now,
          },
        );
      }
    } else if (result.status === 'not_found' || op.kind === 'delete') {
      const gone = op.external_id ?? (result.status === 'ok' ? result.externalId : null);
      if (gone) {
        await tombstoneLink(ctx, {
          orgId: op.org_id,
          connectionId: op.connection_id,
          objectType: op.object,
          localId: op.pass_id,
          externalId: gone,
        });
      }
    }
    // What we just sent: an inbound record carrying exactly this is our own echo (conflicts-rules.ts).
    if (result.status === 'ok' && op.kind !== 'delete') {
      await markPushed(ctx, {
        orgId: op.org_id,
        connectionId: op.connection_id,
        objectType: op.object,
        localId: op.pass_id,
        hash: await hashFields(JSON.parse(op.fields)),
      });
    }
    return true;
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') return true;
    ctx.log.error('connection.op_link_failed', {
      code: 'CONNECTION_OP_LINK_FAILED',
      connectionId: op.connection_id,
      object: op.object,
    });
    return false;
  }
}
