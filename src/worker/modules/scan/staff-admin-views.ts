import { PlainLineSchema } from '../../../shared/contracts/common.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ConflictError, UnauthenticatedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { captureConsoleFeed, consoleReadAuthority } from './feed-console-page.ts';
import type { ConsoleAuthority } from './feed-projection.ts';
import { isDonePasslessRow } from './feed-projection-history.ts';
import { toHistoryRow } from './history-row.ts';
import {
  createHistoryEvidenceCache,
  historyEvidenceOf,
  withKeyset,
} from './history-row-evidence.ts';
import { readOrgTimeZone } from './repo-org-clock.ts';
import { readStaffActivity, staffTimeZones } from './repo-staff-activity.ts';
import { readStaffFlags } from './repo-staff-base.ts';
import type { StaffPage } from './repo-staff-page.ts';
import { type AdminStaffResult, noStaff, staffItem } from './repo-staff-rows.ts';

const scannerNameSchema = PlainLineSchema(40);

/**
 * The staff page with each person's last scan, as one snapshot under the viewer's read fence. The
 * scanner's name shows only when its recorded proof, the pass and the viewer's role all allow it;
 * otherwise it reads "Scanner". A time zone that appeared since it was read is a 409. `beside` runs once the
 * viewer is authorized, on the zones' trip, and its value comes back with an authorized result.
 */
export async function staffViews<T = never>(
  ctx: ServiceContext,
  session: SessionAuth,
  authority: ConsoleAuthority,
  rosterPage: StaffPage,
  beside?: () => Promise<T>,
): Promise<AdminStaffResult & { beside?: T }> {
  // The viewer's own practice row shows in Test; nobody else's, and none in Live.
  const page: StaffPage = {
    ...rosterPage,
    viewer: { userId: authority.userId, mode: authority.mode },
  };
  let actor: Awaited<ReturnType<typeof captureConsoleFeed>>;
  try {
    actor = await captureConsoleFeed(ctx, session, authority);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return noStaff(false, true);
    throw error;
  }
  const now = ctx.clock.now();
  // One trip: the scanner zones, the org's own, the stored camera defaults, identify flags and `beside`.
  const [zones, orgZone, flags, extra] = await Promise.all([
    staffTimeZones(ctx.env.DB, consoleReadAuthority(ctx, actor)),
    readOrgTimeZone(ctx.env.DB, actor.orgId),
    readStaffFlags(ctx.env.DB, actor.orgId),
    beside?.(),
  ]);
  const raws = await readStaffActivity(
    ctx.env.DB,
    consoleReadAuthority(ctx, actor),
    zones,
    now,
    page,
    orgZone,
  );
  const scope = raws[0];
  if (scope?.auth_ok !== 1) return noStaff(false, true);
  if (scope.snapshot_ok !== 1)
    throw new ConflictError('Scanner activity changed. Reload and retry.', 'SCAN_STAFF_CHANGED');
  const rows = raws.slice(0, page.limit);
  const scanned = rows.filter((raw) => raw.id !== null).map(toHistoryRow);
  const evidence = await withKeyset(ctx, scanned, () =>
    historyEvidenceOf(ctx, scanned, {
      role: actor.role,
      cache: createHistoryEvidenceCache(),
      requireAvailable: false,
    }),
  );
  return {
    authorized: true,
    snapshotCurrent: true,
    ...(beside ? { beside: extra as T } : {}),
    hasMore: raws.filter((raw) => raw.m_id !== null).length > page.limit,
    items: rows.flatMap((raw) => {
      const name = raw.scanner_name;
      const valid = raw.id !== null && name && scannerNameSchema.safeParse(name).data === name;
      const passless = scanned.some((row) => row.id === raw.id && isDonePasslessRow(row));
      const shown =
        valid && raw.id !== null
          ? passless || evidence.get(raw.id)?.policy?.scannerNameVisible(name)
          : false;
      const item = staffItem(raw, shown ? name : null);
      const flag = item ? flags.get(item.id) : undefined;
      return item
        ? [
            {
              ...item,
              identify: flag?.identify ?? false,
              ...(flag?.cameraDefault ? { cameraDefault: flag.cameraDefault } : {}),
            },
          ]
        : [];
    }),
  };
}
