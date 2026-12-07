import { CLIENT_TS_MAX_AGE_MS } from '../../../shared/scan-offline.ts';
import type { ScanActor } from './actor.ts';
import { ONLINE_SLACK_MS } from './batch-session-window.ts';
import { listKioskPauses } from './repo-kiosk-pauses.ts';

/** The reason a read is recorded under when the kiosk was paused at the time it was made. */
export const KIOSK_PAUSED = 'KIOSK_PAUSED';

/** The reason a batch read is recorded under, in the order the batch weighs them. */
export const recordedReason = (
  r: { unreadable: boolean; crossed: boolean; heldRead: boolean },
  outcomeReason: string | null | undefined,
) =>
  r.unreadable
    ? 'unreadable'
    : r.crossed
      ? 'DEVICE_TYPE_CHANGED'
      : r.heldRead
        ? KIOSK_PAUSED
        : (outcomeReason ?? null);

/**
 * The kiosk's pause windows that reach back to `oldestTs`, as a test on a read's date. A read dated from the
 * moment of a pause up to its resume (an open pause has no end) was made while the kiosk was held; it is
 * recorded and never acted on, however late it syncs. The window is shrunk by the clock slack at both ends, so
 * a read near a boundary is acted on rather than lost to drift.
 */
export async function loadPauseWindow(
  db: D1Database,
  actor: ScanActor,
  oldestTs: number,
  now: number,
): Promise<(clientTs: number) => boolean> {
  if (!actor.scanner) return () => false;
  const rows = await listKioskPauses(db, {
    scannerId: actor.scanner.id,
    orgId: actor.orgId,
    mode: actor.mode,
    since: Math.max(oldestTs, now - CLIENT_TS_MAX_AGE_MS) - ONLINE_SLACK_MS,
  });
  return (ts) =>
    rows.some(
      (r) =>
        ts >= r.paused_at + ONLINE_SLACK_MS &&
        (r.resumed_at === null || ts < r.resumed_at - ONLINE_SLACK_MS),
    );
}
