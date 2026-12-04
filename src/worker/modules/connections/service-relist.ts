import type { Actor } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ConnectionAuthority } from './access.ts';
import type { ConnectionRow } from './repo.ts';
import { startSync } from './schedule.ts';
import { adminBucketMs, adminInstanceId } from './schedule-ids.ts';

/** Starts the run that lists a connection from the start after an edit cleared its cursor. */
export async function startRelist(
  sctx: ServiceContext,
  actor: Actor,
  conn: ConnectionRow,
  authority?: ConnectionAuthority,
): Promise<void> {
  const instanceId = await adminInstanceId(conn, sctx.clock.now(), adminBucketMs(sctx.env));
  await startSync(sctx, conn, 'admin', instanceId, actor.id, authority);
}
