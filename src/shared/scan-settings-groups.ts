import { z } from 'zod';
import { AcceptedCodesSchema } from './contracts/accepted-codes.ts';
import { CheckInModeSchema, CheckInPolicySchema } from './contracts/check-in.ts';
import { ArrangementKeyReadSchema } from './contracts/scan-displays.ts';
import { BUDDY_GROUP, type GroupSpec, type ScreenKind } from './contracts/scan-settings-view.ts';
import { INPUT_GROUPS } from './scan-settings-groups-input.ts';

/**
 * The settings groups of the Scanner and Operator screens (unified settings §2, package S2).
 * Paths are relative to the kind's settings object at each level (`ScannerSettingsSchema`), and
 * `pathsAt.org` names the `scan.*` registry key. A multi-path group's value is an object keyed by
 * the leaf of each path. Staff is a ceiling the server applies (role, identify, camera default),
 * never a group; the guest screen block (`display.customer`) belongs to the Marquee kind; scenes
 * are never on a staff kind. Accepted codes keep their own server merge (D4) and are never
 * presetable. Levels list only where a value is stored today.
 */
const SESSION = ['session'] as const;
const SESSION_DEVICE = ['session', 'device'] as const;

const admission: GroupSpec = {
  key: 'admission',
  section: 'timing',
  paths: ['checkIn.mode'],
  levels: SESSION,
  presetable: true,
  schema: CheckInModeSchema,
};
const validity: GroupSpec = {
  key: 'validity',
  section: 'timing',
  paths: [
    'checkIn.eventId',
    'checkIn.validFrom',
    'checkIn.validUntil',
    'checkIn.durationMinutes',
    'checkIn.durationFrom',
    'checkIn.days',
  ],
  levels: SESSION,
  presetable: false,
  schema: CheckInPolicySchema.refine((v) => v.acceptedCodes === undefined && v.mode === undefined),
};
const hardLimit: GroupSpec = {
  key: 'hardLimit',
  section: 'timing',
  paths: ['hardLimit'],
  levels: SESSION,
  presetable: false,
  schema: z.boolean(),
};
const dailyAmount: GroupSpec = {
  key: 'dailyAmount',
  section: 'timing',
  paths: ['dailyAmount'],
  levels: SESSION,
  presetable: false,
  schema: z.number().int().min(1).max(10_000_000).nullable(),
};
const undoWindow: GroupSpec = {
  key: 'undoWindow',
  section: 'timing',
  paths: ['scan.undoWindowMinutes'],
  levels: ['org'],
  presetable: false,
  schema: z.number().int().min(1).max(60),
};

const sound: GroupSpec = {
  key: 'sound',
  section: 'screen',
  paths: ['sound'],
  levels: SESSION,
  presetable: true,
  schema: z.boolean(),
};
/** No stored field yet (`screen.buddy` is stripped on write): no level until V1 adds one. */
const buddy: GroupSpec = { ...BUDDY_GROUP, levels: [] };
const appearance: GroupSpec = {
  key: 'appearance',
  section: 'screen',
  paths: ['appearance'],
  levels: SESSION_DEVICE,
  presetable: true,
  schema: z.enum(['system', 'light', 'dark']),
};
const monitorAudience: GroupSpec = {
  key: 'monitorAudience',
  section: 'screen',
  paths: ['monitorAudience'],
  levels: SESSION_DEVICE,
  presetable: false,
  schema: z.enum(['public', 'staff']),
};
const resultFrame: GroupSpec = {
  key: 'resultFrame',
  section: 'screen',
  paths: ['resultFrame'],
  pathsAt: { org: ['scan.resultFrame'] },
  levels: ['org', 'session'],
  presetable: true,
  nullMeans: 'followOrg',
  schema: z.boolean().nullable(),
};

const arrangement: GroupSpec = {
  key: 'arrangement',
  section: 'arrangement',
  paths: ['display.arrangement'],
  levels: ['setup', 'device'],
  presetable: true,
  schema: ArrangementKeyReadSchema,
};

/** Its own server merge (D4): never presetable, never a template field. */
const acceptedCodes: GroupSpec = {
  key: 'acceptedCodes',
  section: 'accepted',
  paths: ['checkIn.acceptedCodes'],
  pathsAt: { org: ['scan.acceptedCodes'] },
  levels: ['org', 'setup', 'session'],
  presetable: false,
  schema: AcceptedCodesSchema,
};

/** In the fixed section order. Scanner and Operator carry the same groups; the device's capabilities hide some. */
const STAFF_GROUPS: readonly GroupSpec[] = [
  ...INPUT_GROUPS,
  admission,
  validity,
  hardLimit,
  dailyAmount,
  undoWindow,
  sound,
  buddy,
  appearance,
  monitorAudience,
  resultFrame,
  arrangement,
  acceptedCodes,
];

export type StaffScreenKind = Extract<ScreenKind, 'scanner' | 'operator'>;
export const SCAN_SETTINGS_GROUPS: Readonly<Record<StaffScreenKind, readonly GroupSpec[]>> = {
  scanner: STAFF_GROUPS,
  operator: STAFF_GROUPS,
};

export const scanSettingsGroups = (kind: StaffScreenKind): readonly GroupSpec[] =>
  SCAN_SETTINGS_GROUPS[kind];
