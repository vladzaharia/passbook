import type { z } from 'zod';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScanLiveSnapshotSchema } from '../../../shared/contracts/scan-setups.ts';
import { isMonitorRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { LiveAttachment, LiveRecipient } from './live-auth.ts';
import { livePlaces } from './live-places.ts';
import { liveRowsFor, watches } from './live-render.ts';
import type { LiveRingRow } from './live-ring.ts';
import { getScanner } from './repo-device.ts';

/** What an authenticated screen reads of the ring: its unseen rows, the cursor and the places. */
export async function snapshotOf(
  ctx: ServiceContext,
  attachment: LiveAttachment,
  recipient: LiveRecipient,
  ring: LiveRingRow[],
  after: string | null | undefined,
  at: number,
): Promise<z.infer<typeof ScanLiveSnapshotSchema>> {
  // A customer reconnect never replays a previous person's result.
  const cursor = ring.at(-1)?.row.id ?? null;
  if (attachment.role === 'customer')
    return { rows: [], cursor, welcome: recipient.customer.welcome };
  const index = after ? ring.findIndex((r) => r.row.id === after) : -1;
  const unseen = ring.slice(index + 1);
  const rows = await liveRowsFor(ctx, recipient, unseen, { replay: true });
  const places = await livePlaces(
    ctx,
    recipient,
    unseen.filter((entry) => watches(recipient, entry)),
    at,
  );
  return { rows, cursor, ...(places.length ? { places } : {}) };
}

/** Whether a live row may come from this scanner: a live staff device or monitor of the same org and mode. */
export async function publishingSource(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<boolean> {
  const source = await getScanner(ctx.env.DB, scannerId);
  return (
    !!source &&
    source.orgId === orgId &&
    source.mode === mode &&
    (isStaffDeviceRole(source.deviceRole) || isMonitorRole(source.deviceRole)) &&
    source.revokedAt === null
  );
}
