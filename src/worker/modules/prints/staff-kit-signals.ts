import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import type { KitPrintRequest, TrainingModuleId } from '../../../shared/contracts/scan-practice.ts';
import type { SetupSignal } from '../../../shared/staff-training/module-types.ts';
import { MODULES } from '../../../shared/staff-training/modules.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';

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

/** Preset modules, auto-on modules (§7.2) and the ones switched on by hand, minus the ones switched off. */
export function effectiveModules(
  setup: KitPrintRequest['setup'],
  signals: ReadonlySet<SetupSignal> = new Set(),
): TrainingModuleId[] {
  const preset = PRESET_BY_ID[setup.preset];
  const auto = MODULES.filter(
    (m) =>
      m.autoOn.signals.some((s) => signals.has(s)) ||
      m.autoOn.setupPresets.some((p) => preset.follows.includes(p)),
  ).map((m) => m.id);
  const set = new Set<TrainingModuleId>([...preset.modules, ...auto, ...setup.modulesOn]);
  for (const m of setup.modulesOff) set.delete(m);
  return [...set];
}
