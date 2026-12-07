import type { TrainingModuleId } from '../contracts/scan-practice.ts';
import type { TrainingModuleDef } from './module-types.ts';
import { MODULES_A } from './modules-a.ts';
import { MODULES_B } from './modules-b.ts';

/** Every module of §7.2. Copy (name, guide row, briefing question, pocket row words) is keyed by the same id. */
export const MODULES: readonly TrainingModuleDef[] = [...MODULES_A, ...MODULES_B];

export const MODULE_BY_ID = Object.fromEntries(MODULES.map((m) => [m.id, m])) as Record<
  TrainingModuleId,
  TrainingModuleDef
>;

/** Modules in every piece whatever the preset: the rule, We accept, Won't scan, Who decides, This door, Undo, the grey line. */
export const CORE_PARTS = [
  'rule',
  'we_accept',
  'wont_scan',
  'who_decides',
  'this_door',
  'undo',
  'grey_line',
] as const;

/** Groups of the module list, in display order. */
export const MODULE_GROUP_IDS = ['door', 'codes', 'staff', 'guests', 'screens', 'other'] as const;
export type ModuleGroupId = (typeof MODULE_GROUP_IDS)[number];

export const MODULE_GROUP: Record<TrainingModuleId, ModuleGroupId> = {
  ins_outs: 'door',
  wrong_door: 'door',
  groups: 'door',
  photo_name: 'door',
  screenshots: 'door',
  capacity: 'door',
  offline: 'door',
  livecode: 'codes',
  printed: 'codes',
  tags: 'codes',
  approval: 'staff',
  badges: 'staff',
  visitors: 'guests',
  marquee: 'screens',
  counter: 'other',
  pickup: 'other',
  house_rules: 'other',
};
