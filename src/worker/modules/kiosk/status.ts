import { NfcReaderStatusSchema } from '../../../shared/contracts/nfc-reader.ts';
import { KioskStatusSchema } from '../../../shared/contracts/scan-kiosk.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { localDayStart } from '../scan/counts.ts';
import { MISSES_PER_WINDOW } from '../scan/misses.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { kioskPinLock } from './pin-lock.ts';
import { kioskHelpRows, kioskMissWindows, kioskPathCounts, kioskStatusRow } from './repo-status.ts';

const MISS_WINDOW_MS = 10 * 60_000;
const PATHS = {
  kiosk_scan: 'pass',
  kiosk_find: 'findMe',
  kiosk_code: 'code',
  kiosk_walk_in: 'walkIn',
  kiosk_group: 'group',
  kiosk_leave: 'leaving',
} as const;

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return Math.round(
    sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2,
  );
};

function readerOf(ctx: ServiceContext, orgId: string, raw: string | null) {
  if (!raw) return null;
  try {
    const parsed = NfcReaderStatusSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // Falls through to the log below.
  }
  ctx.log.warn('kiosk.status.reader_invalid', { orgId, code: 'KIOSK_STATUS_READER_INVALID' });
  return null;
}

/** The live mirror of one kiosk and today's numbers, with the day in the session's zone. */
export async function kioskStatus(ctx: ServiceContext, session: ScanningSessionRow, id: string) {
  const { org_id: orgId, mode } = session;
  const now = ctx.clock.now();
  const since = localDayStart(now, session.time_zone);
  const db = ctx.env.DB;
  const [row, paths, help, misses, lock] = await Promise.all([
    kioskStatusRow(db, orgId, mode, id),
    kioskPathCounts(db, orgId, mode, id, since),
    kioskHelpRows(db, orgId, mode, id, since),
    kioskMissWindows(db, orgId, mode, id, since),
    kioskPinLock(ctx, orgId, id, mode),
  ]);
  const today = { pass: 0, findMe: 0, code: 0, walkIn: 0, group: 0, leaving: 0 };
  for (const { via, n } of paths) {
    const key = PATHS[via as keyof typeof PATHS];
    if (key) today[key] += n;
  }
  const window = now - (now % MISS_WINDOW_MS);
  return KioskStatusSchema.parse({
    screen: row?.screen ?? null,
    at: row?.at ?? null,
    battery:
      row && row.battery_pct !== null
        ? { pct: row.battery_pct, charging: row.charging === 1 }
        : null,
    camera: row?.camera ?? null,
    nfcReader: readerOf(ctx, orgId, row?.nfc_reader ?? null),
    today,
    help: {
      opened: help.length,
      medianAnswerS: median(
        help
          .filter((h) => h.claimed_at !== null)
          .map((h) => Math.round(((h.claimed_at ?? h.raised_at) - h.raised_at) / 1000)),
      ),
    },
    misses: {
      today: misses.reduce((sum, m) => sum + m.count, 0),
      locked: misses.some((m) => m.window_start === window && m.count > MISSES_PER_WINDOW),
    },
    ...lock,
  });
}
