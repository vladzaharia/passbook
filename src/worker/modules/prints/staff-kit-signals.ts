import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import type { KitPrintRequest, TrainingModuleId } from '../../../shared/contracts/scan-practice.ts';
import type { SetupSignal } from '../../../shared/staff-training/module-types.ts';
import { effectiveModuleIds, type TrainingFacts } from '../../../shared/staff-training/resolve.ts';

/** What the session itself shows; template, zone and badge signals come from `dataSignals`. */
export interface SessionFacts {
  settings: Pick<
    ScannerSettings,
    | 'checkIn'
    | 'showPhoto'
    | 'offline'
    | 'whenOffline'
    | 'hardLimit'
    | 'letInAgain'
    | 'tags'
    | 'reader'
  >;
  hours: string | null;
  eventIds: readonly string[];
}

/** The §7.2 "On by" signals the session's own settings, hours and accepts make true. */
export function setupSignals(f: SessionFacts): Set<SetupSignal> {
  const s = f.settings;
  const mode = s.checkIn?.mode;
  const on: [SetupSignal, boolean][] = [
    ['checkin_limited', mode !== undefined && mode !== 'unlimited'],
    ['tracks_in_out', mode === 'in_out'],
    ['event_pinned', f.eventIds.length > 0 || Boolean(s.checkIn?.eventId)],
    ['hours_set', f.hours !== null],
    ['show_photo', s.showPhoto === true],
    [
      'offline_decide_or_list',
      s.offline && (s.whenOffline === 'decide' || s.whenOffline === 'list'),
    ],
    ['hard_limit', s.hardLimit === true],
    ['produces_needs_approval', s.letInAgain === 'manager'],
    ['tags_on', s.tags !== undefined || s.reader === 'nfc'],
  ];
  return new Set(on.filter(([, v]) => v).map(([k]) => k));
}

/** What the org's plan and the platform settings take away; `effectiveModules` leaves these modules out. */
export type ModuleGates = Pick<TrainingFacts, 'planOff' | 'planFor' | 'hidden' | 'counts'>;

/** Preset modules, auto-on modules (§7.2) and the ones switched on by hand, minus the ones switched off and the gated ones. */
export function effectiveModules(
  setup: KitPrintRequest['setup'],
  signals: ReadonlySet<SetupSignal> = new Set(),
  gates: ModuleGates = {},
): TrainingModuleId[] {
  return effectiveModuleIds(setup, { signals, ...gates });
}
