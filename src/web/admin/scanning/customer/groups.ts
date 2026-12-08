import { z } from 'zod';
import {
  BRIGHTNESS_GROUP,
  BUDDY_GROUP,
  SCENES_GROUP,
} from '@/shared/contracts/scan-settings-spec.ts';
import type { GroupSpec } from '@/shared/contracts/scan-settings-view.ts';
import { CUSTOMER_GROUP_TITLE_NAMES, CUSTOMER_PRESET_NAMES } from '@/shared/copy/scan-customer.ts';

/** The customer kind's groups, in sheet order. Values are the stored shapes, `paths` say where. */
const loose = z.unknown();
const LEVELS = ['org', 'setup', 'session', 'device'] as const;
/** The session takes only words, a welcome and a refused line: the look and timing groups stop at the device. */
const NOT_SESSION = ['org', 'setup', 'device'] as const;

const MODULES: GroupSpec<'modules'> = {
  key: 'modules',
  section: 'modules',
  paths: ['modules'],
  gate: 'scanning.display',
  levels: NOT_SESSION,
  presetable: true,
  schema: loose,
};
const VERDICT: GroupSpec<'verdict'> = {
  key: 'verdict',
  section: 'verdict',
  paths: [
    'verdict.style',
    'verdict.layout',
    'verdict.arrows',
    'verdict.fill',
    'verdict.glyphSize',
    'verdict.caps',
    'verdict.routeStyle',
  ],
  gate: 'scanning.display',
  levels: NOT_SESSION,
  presetable: true,
  schema: loose,
};
const WORDS: GroupSpec<'words'> = {
  key: 'words',
  section: 'words',
  paths: ['verdict.slots'],
  pathsAt: { session: ['customer.welcome', 'customer.refusedLine', 'customer.verdict.words'] },
  gate: 'scanning.display',
  levels: LEVELS,
  presetable: true,
  schema: loose,
};
const ROUTES: GroupSpec<'routes'> = {
  key: 'routes',
  section: 'routes',
  paths: ['verdict.route', 'verdict.routes', 'verdict.deskRoute', 'verdict.holdRoute'],
  gate: 'scanning.displayCustom',
  levels: NOT_SESSION,
  presetable: false,
  schema: loose,
};
const TIMING: GroupSpec<'timing'> = {
  key: 'timing',
  section: 'timing',
  paths: ['dwell'],
  gate: 'scanning.display',
  levels: NOT_SESSION,
  presetable: true,
  schema: loose,
};

/** Sound, Buddy, scenes and brightness: the device and the scanner's own, never the session's. */
const SOUND: GroupSpec<'sound'> = {
  key: 'sound',
  section: 'screen',
  paths: ['sound'],
  levels: ['org', 'setup'],
  presetable: false,
  schema: z.boolean(),
};
export const SCREEN_GROUP_SPECS: readonly GroupSpec[] = [
  SOUND,
  { ...BUDDY_GROUP, levels: NOT_SESSION },
  { ...SCENES_GROUP, levels: NOT_SESSION },
  { ...BRIGHTNESS_GROUP, levels: NOT_SESSION },
];

/** The keys the Screen group owns; the session sheet leaves them out. */
export const SCREEN_KEYS: readonly string[] = SCREEN_GROUP_SPECS.map((spec) => spec.key);

export const CUSTOMER_GROUP_SPECS: readonly GroupSpec[] = [
  MODULES,
  VERDICT,
  WORDS,
  ROUTES,
  TIMING,
  ...SCREEN_GROUP_SPECS,
];

export const CUSTOMER_GROUP_TITLES: Readonly<Record<string, string>> = CUSTOMER_GROUP_TITLE_NAMES;

export const presetLabel = (id: string): string =>
  (CUSTOMER_PRESET_NAMES as Record<string, string>)[id] ?? id;
