import { z } from 'zod';
import type { GroupSpec } from '@/shared/contracts/scan-settings-view.ts';
import { CUSTOMER_PRESET_NAMES } from '@/shared/copy/scan-customer.ts';

/** The customer kind's groups, in sheet order. Values are the stored shapes, `paths` say where. */
const loose = z.unknown();
const LEVELS = ['org', 'setup', 'session', 'device'] as const;

const MODULES: GroupSpec<'modules'> = {
  key: 'modules',
  section: 'modules',
  paths: ['modules'],
  gate: 'scanning.display',
  levels: LEVELS,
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
  levels: LEVELS,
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
  levels: ['org', 'setup', 'device'],
  presetable: false,
  schema: loose,
};
const TIMING: GroupSpec<'timing'> = {
  key: 'timing',
  section: 'timing',
  paths: ['dwell'],
  gate: 'scanning.display',
  levels: LEVELS,
  presetable: true,
  schema: loose,
};

/** Sound, Buddy, scenes and brightness (M1b) join here; the sheet draws them through `renderScreen`. */
export const SCREEN_GROUP_SPECS: readonly GroupSpec[] = [];

export const CUSTOMER_GROUP_SPECS: readonly GroupSpec[] = [
  MODULES,
  VERDICT,
  WORDS,
  ROUTES,
  TIMING,
  ...SCREEN_GROUP_SPECS,
];

export const CUSTOMER_GROUP_TITLES: Readonly<Record<string, string>> = {
  modules: 'Modules',
  verdict: 'Verdict',
  words: 'Words',
  routes: 'Routes',
  timing: 'Timing',
  screen: 'Screen',
};

/** Which groups a look preset fills, for the gallery's diff. */
export const LOOK_REPLACES = ['modules', 'verdict', 'words'] as const;

export const presetLabel = (id: string): string =>
  (CUSTOMER_PRESET_NAMES as Record<string, string>)[id] ?? id;
