import { CLIENT_TS_SLACK_MS, offlineModeOf } from '../../../shared/scan-offline.ts';
import type { ScanActor } from './actor.ts';
import type { SessionChange } from './repo-roster.ts';
import { captureObservedScanningSession } from './scanning-workspace-observation.ts';
import { type HoursFields, openAt } from './session-hours.ts';

/**
 * Clock drift between a door and the server, around its last clean contact. The floor is a server time and a
 * read's date is the door's clock, so a door running behind would lose honest reads around the contact.
 * The same bound as a future date (`CLIENT_TS_SLACK_MS`) is what the server already tolerates; a read taken
 * at server time because of the floor logs how far before it was dated.
 */
export const ONLINE_SLACK_MS = CLIENT_TS_SLACK_MS;

interface StateAt {
  status: string;
  mode: string;
  /** Hours, hold and zone in force then; null when the log has none (older rows): the current ones apply. */
  timing: HoursFields | null;
}

const timingOf = (raw: string | null): HoursFields | null => {
  if (!raw) return null;
  try {
    const t = JSON.parse(raw) as { hours: string | null; hold: string | null; timeZone: string };
    return { hours: t.hours, hold: t.hold, time_zone: t.timeZone };
  } catch {
    return null;
  }
};

/** The session's status, offline mode and timing in force at `t`, from its recorded changes; the current ones when it never changed. */
function stateAt(actor: ScanActor, changes: readonly SessionChange[], t: number): StateAt {
  const past = changes.filter((c) => c.at <= t).at(-1);
  const later = changes.find((c) => c.at > t);
  // A row from before timing was kept has none: the next row's `prev_timing` is what was in force until it.
  if (past)
    return {
      status: past.status,
      mode: past.mode,
      timing: timingOf(past.timing) ?? timingOf(later?.prev_timing ?? null),
    };
  if (later)
    return {
      status: later.prev_status,
      mode: later.prev_mode,
      timing: timingOf(later.prev_timing),
    };
  return {
    status: actor.scanningSession?.status ?? 'active',
    mode: offlineModeOf(actor.settings),
    timing: null,
  };
}

/**
 * Was the session taking reads at `t`, and could the door honestly have made one then? Each read is judged by
 * the status, mode, hours and hold in force at its own time (recorded when they changed, so an Open now or an
 * hours edit made later moves nothing), and by the door's last online contact: a read dated before it is a
 * backdated one. A read that fails is recorded as a conflict and never admitted.
 */
export function sessionAcceptsAt(
  actor: ScanActor,
  t: number,
  changes: readonly SessionChange[],
  onlineAt = 0,
): boolean {
  if (t < onlineAt - ONLINE_SLACK_MS) return false;
  const state = stateAt(actor, changes, t);
  // A scanner outside a session has no history: its last edit dates a switch to Stop.
  if (state.mode === 'stop' && (actor.scanningSession || t >= (actor.scanner?.updatedAt ?? 0)))
    return false;
  if (state.status !== 'active') return false;
  const hours = state.timing ?? captureObservedScanningSession(actor)?.parent;
  return !hours || openAt(hours, t);
}
