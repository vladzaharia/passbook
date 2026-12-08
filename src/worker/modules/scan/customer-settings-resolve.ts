import type { Json } from '../../../shared/contracts/common.ts';
import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import type { Level, SheetLevel, Source } from '../../../shared/contracts/scan-settings-view.ts';
import { isCustomerRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { CUSTOMER_DEFAULTS, CUSTOMER_GROUPS } from './customer-settings-groups.ts';
import { DISPLAY_KEYS, type Layer, settingsLayer } from './customer-settings-layers.ts';

export type Layers = Partial<Record<Level, Layer>>;

export interface Resolved {
  value: Json;
  source: Source;
}

/** The levels a sheet reads, general to specific: the sheet's own level is the last. */
const CHAIN: Record<SheetLevel, readonly Level[]> = {
  org: ['org'],
  setup: ['org', 'setup'],
  session: ['org', 'session'],
  device: ['org', 'session', 'device'],
};

/** A screen with no session reads Org, then its own setup: there is no session or device row. */
export const chainFor = (level: SheetLevel, standalone: boolean): readonly Level[] =>
  level === 'device' && standalone ? CHAIN.setup : CHAIN[level];

/** Queue (`line`) and Compact (`strip`) leave Buddy off unless a level turns it on. */
const BUDDY_OFF_LOOKS: readonly Json[] = ['line', 'strip'];

/**
 * The one merge, for the sheet and the live screen alike: the most specific level in `chain` that
 * sets the group wins. Buddy, unset, follows the look; any other group falls to its default.
 */
export function resolveKey(key: string, chain: readonly Level[], layers: Layers): Resolved {
  const levels: readonly Level[] = CUSTOMER_GROUPS.find((group) => group.key === key)?.levels ?? [];
  for (const level of [...chain].reverse()) {
    if (!levels.includes(level)) continue;
    const value = layers[level]?.[key];
    if (value !== undefined) return { value: value as Json, source: level };
  }
  if (key === 'buddy')
    return BUDDY_OFF_LOOKS.includes(resolveKey('preset', chain, layers).value)
      ? { value: false, source: 'preset' }
      : { value: true, source: 'default' };
  return { value: CUSTOMER_DEFAULTS[key] ?? null, source: 'default' };
}

/**
 * What a live customer screen runs on: its own settings (the setup row, or the session's merged with
 * the device's) with the org's default filled in for each field the screen does not set. The same
 * `resolveKey` as the sheet, over Org then the screen's own level.
 */
export function applyOrgDefaults(
  settings: ScannerSettings,
  own: Layer,
  org: Layer,
  scenesKilled = false,
  topLevel = true,
): ScannerSettings {
  const layers: Layers = { org, setup: own };
  const chain = chainFor('setup', true);
  const display: Record<string, unknown> = { ...settings.display?.customer };
  const out: Record<string, unknown> = { ...settings };
  let changed = false;
  for (const key of DISPLAY_KEYS) {
    const r = resolveKey(key, chain, layers);
    if (r.source !== 'org') continue;
    display[key] = r.value;
    changed = true;
  }
  // A staff screen with a customer region keeps its own sound and appearance; only display.customer is shared.
  for (const key of topLevel ? (['sound', 'appearance'] as const) : []) {
    const r = resolveKey(key, chain, layers);
    if (r.source !== 'org') continue;
    out[key] = r.value;
    changed = true;
  }
  // The platform kill switch turns scenes off wherever they were set, org or screen.
  if (scenesKilled && display.scenes !== undefined && display.scenes !== 'off') {
    display.scenes = 'off';
    changed = true;
  }
  if (!changed) return settings;
  return { ...out, display: { ...settings.display, customer: display } } as ScannerSettings;
}

/**
 * A customer screen's settings with the org default filled in, for every path that serves them (the
 * console list, the live socket and GET /scan/session). `raw` is the settings document the screen
 * runs on; the platform scenes kill switch is read from the environment here, once.
 */
export const screenWithOrgDefaults = (
  ctx: ServiceContext,
  orgId: string,
  settings: ScannerSettings,
  raw: string,
  org: Layer,
  deviceRole?: string,
): ScannerSettings =>
  applyOrgDefaults(
    settings,
    settingsLayer(ctx, orgId, 'setup', raw),
    org,
    ctx.env.SCREEN_SCENES_ENABLED === '0',
    deviceRole === undefined || isCustomerRole(deviceRole),
  );
