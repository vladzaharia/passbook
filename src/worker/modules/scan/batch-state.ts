import { offlineModeOf } from '../../../shared/scan-offline.ts';
import type { ScanActor } from './actor.ts';
import type { SessionChange } from './repo-roster.ts';
import type { HoursFields } from './session-hours.ts';

export interface StateAt {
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
export function stateAt(actor: ScanActor, changes: readonly SessionChange[], t: number): StateAt {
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
