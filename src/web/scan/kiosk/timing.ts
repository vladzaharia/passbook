import { STAFF_HOLD_MS, STAFF_SHEET_IDLE_MS } from '../staff-sheet/idle.ts';
import { SCAN_TIMING } from '../timing.ts';

/** Kiosk timings, in ms (flows.md sections 1, 6, 10; motion.md). Time itself is injected, never read here. */
export const KIOSK_TIMING = {
  /** "Checking pass" shows only after this, so a fast answer does not flash it. */
  CHECKING_DELAY: SCAN_TIMING.SPINNER_DELAY,
  /** A request still unanswered after this long is given up: the guest is sent to the desk. */
  CHECK_TIMEOUT: 15_000,
  /** A welcome or goodbye holds this long, then home. */
  OK_HOLD: 4000,
  /** A voluntary account QR expires from the same arrival, even after a late tap. */
  RECEIPT_HOLD: 15_000,
  /** A see-the-desk or locked screen holds this long, or until Done. */
  REFUSED_HOLD: 8000,
  /** A handoff QR holds this long with a Done button. */
  HANDOFF_HOLD: 30_000,
  /** "Opened on your phone", then home. */
  OPENED_HOLD: 3000,
  /** The staff menu locks after this long without a tap. */
  MENU_LOCK: STAFF_SHEET_IDLE_MS,
  /** Hold the top-left corner this long to open the staff PIN pad. */
  STAFF_HOLD: STAFF_HOLD_MS,
  HEARTBEAT: 30_000,
  /** After this long offline the attract screen says "Please see the desk". */
  OFFLINE_AFTER: 10_000,
  /** Help and the hub's ring are read this often. */
  POLL: 5000,
  /** Find me locks for this long after 3 misses; the lock belongs to the device. */
  LOOKUP_LOCK: 60_000,
  LOOKUP_MISSES: 3,
  /** Find me hides this long once the server's per-device cap answers 429. */
  LOOKUP_CAP_LOCK: 10 * 60_000,
} as const;
