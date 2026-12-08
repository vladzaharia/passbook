import { z } from 'zod';
import type { Json } from '../../../shared/contracts/common.ts';
import {
  CustomerDisplaySettingsSchema,
  MarqueePresetSchema,
  SessionCustomerSettingsSchema,
  SessionVerdictSchema,
} from '../../../shared/contracts/scan-customer-display.ts';
import type { Level } from '../../../shared/contracts/scan-settings-base.ts';
import {
  BUDDY_GROUP,
  type GroupSpec,
  SCENES_GROUP,
} from '../../../shared/contracts/scan-settings-spec.ts';

const display = CustomerDisplaySettingsSchema.shape;
const DISPLAY_LEVELS = ['org', 'setup', 'device'] as const satisfies readonly Level[];
/** The Screen group also sits at the session; look, routing and words do not. */
const SCREEN_LEVELS = ['org', 'setup', 'session', 'device'] as const satisfies readonly Level[];

/** A display group is stored at `display.customer.<key>`; the org keeps it at `screen.customer.<key>`. */
const displayGroup = <K extends string>(
  key: K,
  section: GroupSpec['section'],
  schema: z.ZodType,
  presetable: boolean,
  levels: readonly Level[] = DISPLAY_LEVELS,
) =>
  ({
    key,
    section,
    paths: [`display.customer.${key}`],
    pathsAt: { org: [`screen.customer.${key}`] },
    levels,
    presetable,
    schema,
  }) as const satisfies GroupSpec<K>;

/** A field of the session's customer block: the session level only, as the session schema accepts it. */
const sessionField = <K extends string>(key: K, path: string, schema: z.ZodType) =>
  ({
    key,
    section: 'words',
    paths: [`customer.${path}`],
    levels: ['session'],
    presetable: false,
    schema,
  }) as const satisfies GroupSpec<K>;
const sessionWord = <K extends string>(key: K) => sessionField(key, key, z.boolean());
const session = SessionCustomerSettingsSchema.shape;

/** The customer screen's groups in sheet order. */
export const CUSTOMER_GROUPS = [
  displayGroup('preset', 'look', MarqueePresetSchema, false),
  displayGroup('readerEdge', 'input', display.readerEdge, true),
  displayGroup('dwell', 'timing', display.dwell, false),
  displayGroup('modules', 'modules', display.modules, true),
  displayGroup('verdict', 'verdict', display.verdict, true),
  displayGroup('brightness', 'screen', display.brightness, false, SCREEN_LEVELS),
  {
    key: 'sound',
    section: 'screen',
    paths: ['sound'],
    pathsAt: { org: ['screen.customer.sound'] },
    levels: SCREEN_LEVELS,
    presetable: false,
    schema: z.boolean(),
  },
  {
    key: 'appearance',
    section: 'screen',
    paths: ['appearance'],
    pathsAt: { org: ['screen.customer.appearance'] },
    levels: SCREEN_LEVELS,
    presetable: false,
    schema: z.enum(['system', 'light', 'dark']),
  },
  { ...BUDDY_GROUP, levels: SCREEN_LEVELS, pathsAt: { org: ['screen.customer.buddy'] } },
  { ...SCENES_GROUP, levels: SCREEN_LEVELS, pathsAt: { org: ['screen.customer.scenes'] } },
  sessionField('welcome', 'welcome', session.welcome.unwrap()),
  sessionField('refusedLine', 'refusedLine', session.refusedLine.unwrap()),
  sessionField('verdictWords', 'verdict.words', SessionVerdictSchema.shape.words.unwrap()),
  sessionWord('greet'),
  sessionWord('showReady'),
  sessionWord('showDraft'),
] as const satisfies readonly GroupSpec[];

/** What a group reads as when no level sets it; null is "unset" (the preset or the role decides). */
export const CUSTOMER_DEFAULTS: Readonly<Record<string, Json>> = {
  preset: 'auto',
  readerEdge: 'auto',
  dwell: null,
  modules: null,
  verdict: null,
  brightness: null,
  sound: false,
  appearance: null,
  buddy: true,
  scenes: 'off',
  welcome: null,
  refusedLine: null,
  verdictWords: null,
  greet: true,
  showReady: true,
  showDraft: true,
};

/** What an unreadable stored value reads as: the stricter side, so a bad row never opens a feature. */
export const CUSTOMER_STRICTER: Readonly<Record<string, Json>> = {
  sound: false,
  buddy: false,
  scenes: 'off',
};
