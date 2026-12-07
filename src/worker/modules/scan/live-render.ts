import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import { isCustomerRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { LiveRecipient } from './live-auth.ts';
import { initialsOf } from './live-initials.ts';
import { longestHoldMs } from './live-level2.ts';
import { identityOf, isPublicMonitor, publicMonitorRow } from './live-render-audience.ts';
import { customerRow } from './live-render-customer.ts';
import { type LiveRingRow, livePhotoUrl, redactedRow } from './live-ring.ts';
import { liveRowsStmt } from './repo-live-render.ts';
import { scanReadAuthority } from './repo-read-authority.ts';

const CUSTOMER_WINDOW_MS = 10_000;

/**
 * A recipient watches every scanner it lists, every scan of a session, event or zone it names, and
 * never its own screen. A customer screen sees only its scanners and sessions: never an event or a
 * zone, so it cannot receive traffic from beyond the counter in front of it.
 */
export function watches(recipient: LiveRecipient, entry: LiveRingRow) {
  const { watch, actor } = recipient;
  const source = entry.row.scannerId;
  if (actor.scanner === null || actor.scanner.id === source) return false;
  if (watch.allOrg || watch.scannerIds.includes(source)) return true;
  if (entry.sessionId && watch.sessionIds?.includes(entry.sessionId)) return true;
  if (isCustomerRole(actor.scanner.deviceRole)) return false;
  if (entry.eventId && watch.eventId === entry.eventId) return true;
  return (watch.zoneIds ?? []).some((zone) => entry.zoneIds?.includes(zone));
}

/** The occupancy fields a monitor of this role may read: counts for a door, who and how long from a desk. */
function monitorExtras(row: ScanLiveRow, role: ScanRole | null): Partial<ScanLiveRow> {
  const desk = role !== null && role !== 'door';
  return {
    ...(row.outCause === undefined ? {} : { outCause: row.outCause }),
    ...(row.overrideOf === undefined ? {} : { overrideOf: row.overrideOf }),
    ...(row.occupancy
      ? {
          occupancy: desk
            ? row.occupancy
            : { ...row.occupancy, via: null, stayMs: null, since: null },
        }
      : {}),
    ...(row.reason && desk ? { reason: row.reason } : {}),
    ...(row.resolvedBy && desk ? { resolvedBy: row.resolvedBy } : {}),
  };
}

/**
 * What one recipient may see of a ring row once the scan and pass are known to be current: the
 * pass id, the holder's name only to a role whose own title for the holder is the source's (a
 * staffless monitor reads as the source), and a photo link only to a role the source's photo policy
 * shows and only while the pass image is the one the scan saw. A customer screen never gets identity.
 */
function visibleRow(
  recipient: LiveRecipient,
  entry: LiveRingRow,
  now: number,
  imageCurrent: boolean,
  staffOk: boolean,
): ScanLiveRow {
  const { row } = entry;
  const actor = recipient.actor;
  // A staffless monitor reads with the source's role while the source's staff binding still holds.
  const role = actor.role ?? (staffOk ? entry.sourceRole : null);
  const visible = { ...redactedRow(row, false), ...monitorExtras(row, role), passId: row.passId };
  if (!role) return visible;
  const initials = identityOf(recipient) === 'initials';
  const named = entry.holderRoles.includes(role) && row.holder ? row.holder.slice(0, 40) : null;
  const holder = named && initials ? initialsOf(named) || null : named;
  const photo =
    !initials &&
    imageCurrent &&
    row.passId !== null &&
    actor.settings.showPhoto !== false &&
    entry.photoRoles.includes(role) &&
    (entry.validUntil === null || now <= entry.validUntil);
  return {
    ...visible,
    holder,
    photoUrl: photo && row.passId ? livePhotoUrl(actor, row.passId, row.id) : null,
  };
}

interface LiveFlag {
  i: number;
  scan_ok: number;
  pass_ok: number;
  staff_ok: number;
}

/** One D1 statement: the recipient's authority, and each entry's scan and pass, re-checked. Null: unreadable. */
async function liveFlags(
  ctx: ServiceContext,
  recipient: LiveRecipient,
  entries: readonly LiveRingRow[],
  now: number,
): Promise<Map<number, LiveFlag> | null> {
  const actor = recipient.actor;
  const auth = scanReadAuthority(actor, { now, read: { stafflessMonitor: true } });
  const result = await liveRowsStmt(ctx.env.DB, auth, actor, entries).all<LiveFlag>();
  return result.success ? new Map(result.results.map((r) => [r.i, r])) : null;
}

/** The scan and its pass are current, and the Wallet has not expired. */
const isLive = (entry: LiveRingRow, flag: LiveFlag, now: number) =>
  entry.row.passId !== null &&
  entry.gen !== null &&
  flag.scan_ok === 1 &&
  flag.pass_ok > 0 &&
  (entry.validUntil === null || now <= entry.validUntil);

/** The same currency check a delivery makes, for one entry: false when the pass moved on. */
export async function entryIsLive(
  ctx: ServiceContext,
  recipient: LiveRecipient,
  entry: LiveRingRow,
): Promise<boolean> {
  const now = ctx.clock.now();
  const flag = (await liveFlags(ctx, recipient, [entry], now))?.get(0);
  return flag !== undefined && isLive(entry, flag, now);
}

/**
 * Render ring rows for one recipient. One D1 statement re-checks the recipient's authority, each
 * row's scan and each row's pass; a row that fails any part is delivered as its redacted shape, and
 * nothing at all when the recipient's own authority fails.
 */
export async function liveRowsFor(
  ctx: ServiceContext,
  recipient: LiveRecipient,
  inputs: readonly LiveRingRow[],
  /** A catch-up replay: a customer verdict past its longest hold goes out as its redacted row, so no screen draws it. */
  options: { replay?: boolean } = {},
): Promise<ScanLiveRow[]> {
  const actor = recipient.actor;
  const customer = isCustomerRole(actor.scanner?.deviceRole);
  const publicOnly = isPublicMonitor(recipient);
  const start = ctx.clock.now();
  const entries = inputs.filter(
    (entry) =>
      watches(recipient, entry) &&
      (!customer || (entry.row.presented && start - entry.row.at <= CUSTOMER_WINDOW_MS)),
  );
  if (!entries.length) return [];
  const flags = await liveFlags(ctx, recipient, entries, start);
  if (!flags) return [];
  const now = ctx.clock.now();
  const out: ScanLiveRow[] = [];
  entries.forEach((entry, i) => {
    const flag = flags.get(i);
    if (!flag || (customer && now - entry.row.at > CUSTOMER_WINDOW_MS)) return;
    const live = isLive(entry, flag, now);
    if (customer) {
      const stale =
        options.replay &&
        entry.row.kind !== 'ready' &&
        now - entry.row.at > longestHoldMs(recipient);
      const body = stale ? redactedRow(entry.row, true) : customerRow(recipient, entry, live);
      if (body) out.push(body);
      return;
    }
    const role = actor.role ?? (flag.staff_ok === 1 ? entry.sourceRole : null);
    const body = live
      ? visibleRow(recipient, entry, now, flag.pass_ok === 2, flag.staff_ok === 1)
      : { ...redactedRow(entry.row, false), ...monitorExtras(entry.row, role) };
    const shown = publicOnly ? publicMonitorRow(body) : body;
    if (shown) out.push(shown);
  });
  return out;
}

/** A single live event goes through the same statement as catch-up. */
export async function liveRowFor(
  ctx: ServiceContext,
  recipient: LiveRecipient,
  input: LiveRingRow,
): Promise<ScanLiveRow | null> {
  return (await liveRowsFor(ctx, recipient, [input]))[0] ?? null;
}
