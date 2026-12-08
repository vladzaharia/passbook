import type { Json } from '../../../shared/contracts/common.ts';
import type {
  GroupSpec,
  Level,
  SheetLevel,
  Source,
} from '../../../shared/contracts/scan-settings-view.ts';

/**
 * What a sheet resolves over, general to specific (default is below the first). The session row holds
 * the saved session settings and overwrites the scanner's setup; a device override sits on top.
 */
export const CHAIN: Record<SheetLevel, readonly Level[]> = {
  org: ['org'],
  setup: ['org', 'setup'],
  session: ['org', 'session'],
  device: ['org', 'setup', 'session', 'device'],
};

/** The value each level holds for one group; absent means the level does not set it. */
export type LayerValues = Partial<Record<Level, unknown>>;

export interface Picked {
  value: Json;
  source: Source;
}

const readPath = (obj: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (at, key) =>
        at && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined,
      obj,
    );

/** A stored object's value for a group's paths; several paths read as an object keyed by each leaf. */
export function valueAt(obj: unknown, paths: readonly string[]): unknown {
  const [only] = paths;
  if (paths.length === 1 && only !== undefined) return readPath(obj, only);
  const found = paths.flatMap((path) => {
    const value = readPath(obj, path);
    return value === undefined ? [] : [[path.split('.').at(-1) ?? path, value] as const];
  });
  return found.length > 0 ? Object.fromEntries(found) : undefined;
}

/** The most specific level of `chain` that holds the group, else the baseline as the default. */
export function pick(
  spec: GroupSpec,
  chain: readonly Level[],
  layers: LayerValues,
  baseline: unknown,
): Picked {
  const accepted: readonly Level[] = spec.levels;
  for (const level of [...chain].reverse()) {
    const value = layers[level];
    if (!accepted.includes(level) || value === undefined) continue;
    if (value === null && spec.nullMeans === 'followOrg') continue;
    return { value: value as Json, source: level };
  }
  return { value: (baseline ?? null) as Json, source: 'default' };
}

/** Where a group's value falls back to: the chain without the sheet's own level. */
export const parentChain = (level: SheetLevel): readonly Level[] => CHAIN[level].slice(0, -1);
