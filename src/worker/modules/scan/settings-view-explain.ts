import type {
  Level,
  ScanHeldBy,
  SettingsGroupView,
  SheetLevel,
} from '../../../shared/contracts/scan-settings-view.ts';
import { isFieldKey, SCAN_FIELDS } from '../../../shared/scan-field-orders.ts';
import { type RawSettings, resolve, STORED_ONLY } from '../../../shared/scan-resolve.ts';

/** The level a sheet stands at, in the resolver's terms: a scanner's own row is its door-side layer. */
const VIEWED: Record<SheetLevel, ScanHeldBy> = {
  org: 'org',
  setup: 'session',
  session: 'session',
  device: 'device',
};

/** Where a resolved value came from, as the level that holds it. */
const HOLDER: Partial<Record<string, ScanHeldBy>> = {
  org: 'org',
  session: 'session',
  device: 'device',
  template: 'template',
};

const asRaw = (v: unknown): RawSettings =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as RawSettings) : {};

/** Objects merge per path, the more specific value replacing; anything else is replaced whole. */
function mergePaths(base: RawSettings, over: RawSettings): RawSettings {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const at = out[key];
    out[key] =
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      at !== null &&
      typeof at === 'object' &&
      !Array.isArray(at)
        ? mergePaths(at as RawSettings, value as RawSettings)
        : value;
  }
  return out;
}

export interface ExplainLayers {
  /** The org's stored values by settings key (flat, `scan.*` included). */
  org: RawSettings;
  setup?: unknown;
  session?: unknown;
  device?: unknown;
}

/**
 * Fills `because` and `heldBy` on each group from the resolver (DIRECTION §7). Values, sources
 * and every other field stay as they are. `heldBy` goes only on a security field whose holder is
 * a level other than the one viewed. Derivation is not live yet (`STORED_ONLY`): a field nothing
 * stores reads `baseline`.
 */
export function explainGroups(
  groups: SettingsGroupView[],
  level: SheetLevel,
  layers: ExplainLayers,
): void {
  const setup = asRaw(layers.setup);
  const door = level === 'setup' ? setup : mergePaths(setup, asRaw(layers.session));
  const resolved = resolve(
    { org: layers.org, session: door, device: asRaw(layers.device) },
    STORED_ONLY,
  );
  for (const group of groups) {
    if (!isFieldKey(group.key)) continue;
    const r = resolved[group.key];
    if (r.because) group.because = r.because;
    if (SCAN_FIELDS[group.key].class !== 'security') continue;
    const holder = r.heldBy ?? HOLDER[r.source as Level];
    if (holder && holder !== VIEWED[level]) group.heldBy = holder;
  }
}
