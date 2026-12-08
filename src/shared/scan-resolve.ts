import type { Source } from './contracts/scan-settings-base.ts';
import type { ScanBecause, ScanHeldBy } from './contracts/scan-settings-because.ts';
import { AUTO, autoDoorShape } from './contracts/scanning-sessions-doors.ts';
import { resolveStored, type StoredLevel } from './scan-derive.ts';
import type { Derived } from './scan-derive-types.ts';
import {
  FIELD_KEYS,
  type FieldEntry,
  type FieldKey,
  SCAN_FIELDS,
  strictestOf,
} from './scan-field-orders.ts';

/**
 * The one resolver of effective scanner settings (DIRECTION §7): org default, then door (session),
 * then device, against the derive table. Server-only: the Console reads its results, never this.
 *
 * Accepted codes differ from the live door on purpose (D5, decided for P1-e): here the org, the
 * session, the device and the template intersect. Today's `acceptedCodesFor` (`accepted-codes.ts`)
 * takes the org only as the default when no other layer is set, and stays authoritative at the door
 * until P1-e switches the live path together with the derivations.
 */

/** A level's stored settings exactly as stored (parsed JSON, no schema defaults). */
export type RawSettings = Readonly<Record<string, unknown>>;

export interface ResolveLayers {
  org?: RawSettings;
  session?: RawSettings;
  device?: RawSettings;
  /** The pass types' accepted codes: they narrow the door's (`scan.display` stays the template's). */
  template?: { acceptedCodes?: readonly unknown[] };
  /** What the event admits and its window, by stored path (`checkIn.mode`, `checkIn.validFrom`, ...). */
  event?: RawSettings;
  /** Staff ceiling: the most an exposure field may expose; a less exposed value stays. */
  staffCeiling?: Partial<Record<FieldKey, unknown>>;
  /** Device facts applied after resolution. Whether the org forces sign-in is read from `org`. */
  facts?: { boundManager?: boolean };
}

export interface ResolvedField {
  value: unknown;
  source: Source;
  /** Absent on a value set by hand. */
  because?: ScanBecause;
  /** The level that holds a value stricter or narrower than the most specific one set. */
  heldBy?: ScanHeldBy;
}
export type ResolvedSettings = Record<FieldKey, ResolvedField>;
export type DerivedSettings = Readonly<Record<FieldKey, Derived>>;

/** Every field derives nothing: only stored values apply (P1-c, before derivation goes live). */
export const STORED_ONLY: DerivedSettings = Object.fromEntries(
  FIELD_KEYS.map((k) => [k, { value: undefined, because: 'baseline', available: true }]),
) as DerivedSettings;

/** The paths where a stored `auto` means "derive here". Elsewhere (`flow`, `display.arrangement`) it is a value. */
const AUTO_PATHS: ReadonlySet<string> = new Set(Object.keys(autoDoorShape));

/**
 * A level's settings without the `auto` values the door contract writes: they read as unset. Anything
 * but a plain object comes back as it was, so a blob that does not read still does not read.
 */
export function withoutAuto<T>(raw: T): T {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  return Object.fromEntries(
    Object.entries(raw).filter(([k, v]) => !(v === AUTO && AUTO_PATHS.has(k))),
  ) as T;
}

/**
 * A stored value at a dotted path; `auto` reads as unset where the door contract writes it. A flat
 * key wins over the nested walk: org settings store `scan.*` keys flat (`contracts/settings.ts`).
 */
export function readPath(raw: RawSettings | undefined, path: string): unknown {
  let at: unknown = raw;
  if (raw && Object.hasOwn(raw, path)) at = raw[path];
  else
    for (const part of path.split('.')) {
      if (at === null || typeof at !== 'object' || Array.isArray(at)) return undefined;
      at = (at as Record<string, unknown>)[part];
    }
  return at === AUTO && AUTO_PATHS.has(path) ? undefined : at;
}

/** A field's value at one level: one path, or the group of paths that level sets (all or none). */
function readField(field: FieldEntry, raw: RawSettings | undefined): unknown {
  if (!field.replacesGroup) return field.stored[0] ? readPath(raw, field.stored[0]) : undefined;
  const group = Object.fromEntries(
    field.stored
      .map((path) => [path, readPath(raw, path)] as const)
      .filter(([, v]) => v !== undefined),
  );
  return Object.keys(group).length ? group : undefined;
}

/** Where the org stores a field under another key than a door's: a group's `pathsAt.org`. */
export const ORG_PATHS: Partial<Record<FieldKey, string>> = {
  acceptedCodes: 'scan.acceptedCodes',
  resultFrame: 'scan.resultFrame',
};

type Level = 'org' | 'event' | 'session' | 'device' | 'template';
const SOURCE: Record<Level, Source> = {
  org: 'org',
  event: 'session',
  session: 'session',
  device: 'device',
  template: 'template',
};
const HELD: Record<Level, ScanHeldBy> = {
  org: 'org',
  event: 'session',
  session: 'session',
  device: 'device',
  template: 'template',
};

function levelsOf(key: FieldKey, field: FieldEntry, layers: ResolveLayers): StoredLevel[] {
  const orgPath = ORG_PATHS[key];
  const org = orgPath ? readPath(layers.org, orgPath) : readField(field, layers.org);
  const out: StoredLevel[] = [{ level: 'org', value: org }];
  if (field.doorOnly) out.push({ level: 'event', value: readField(field, layers.event) });
  out.push({ level: 'session', value: readField(field, layers.session) });
  // D6: a door-only field is refused on a device.
  if (!field.doorOnly) out.push({ level: 'device', value: readField(field, layers.device) });
  if (key === 'acceptedCodes' && layers.template?.acceptedCodes)
    out.push({ level: 'template', value: [...layers.template.acceptedCodes] });
  // An unreadable list fails closed: it admits nothing.
  if (field.intersect)
    for (const s of out) if (s.value !== undefined && !Array.isArray(s.value)) s.value = [];
  return out.filter((s) => s.value !== undefined);
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const lacks = (narrow: unknown, wide: unknown) =>
  (wide as unknown[]).some((v) => !(narrow as unknown[]).includes(v));

function resolveField(key: FieldKey, derived: Derived, layers: ResolveLayers): ResolvedField {
  const field: FieldEntry = SCAN_FIELDS[key];
  const set = levelsOf(key, field, layers);
  const value = resolveStored(key, derived, set);
  const stored = set.filter((s) => s.level !== 'template');
  const specific = stored.at(-1) ?? set.at(-1);
  const fromDerived: ResolvedField = {
    value,
    source: 'default',
    because: derived.because,
    ...(derived.available || !derived.because.startsWith('plan.') ? {} : { heldBy: 'plan' }),
  };
  if (!specific || (field.class !== 'security' && !same(value, specific.value))) return fromDerived;
  const source = SOURCE[specific.level as Level];
  if (field.intersect) {
    if ((value as unknown[]).length === 0) return { value, source, because: 'accepted.none' };
    if (same(value, specific.value)) return { value, source };
    const holder = [...set].reverse().find((s) => lacks(s.value, specific.value)) ?? specific;
    const level = holder.level as Level;
    const because = level === 'template' ? 'template.codes' : 'level.stricter';
    return { value, source, because, heldBy: HELD[level] };
  }
  if (same(value, specific.value)) return { value, source };
  const holder = [...set].reverse().find((s) => same(s.value, value));
  if (!holder) return fromDerived;
  const level = holder.level as Level;
  return { value, source: SOURCE[level], because: 'level.stricter', heldBy: HELD[level] };
}

/** Facts and ceilings that hold after the levels resolve. */
function applyFacts(out: ResolvedSettings, layers: ResolveLayers): void {
  for (const [key, ceiling] of Object.entries(layers.staffCeiling ?? {})) {
    const k = key as FieldKey;
    // Unset stays unset: every exposure field's absent value is its least exposed or required.
    if (SCAN_FIELDS[k].class !== 'exposure' || ceiling === undefined || out[k].value === undefined)
      continue;
    // A ceiling caps: the less exposed of the two, never the ceiling over a closed value.
    const capped = strictestOf(k, [out[k].value, ceiling]);
    if (!same(capped, out[k].value))
      out[k] = { value: capped, source: out[k].source, heldBy: 'staff' };
  }
  const orgForcesSignIn = readField(SCAN_FIELDS.staffSignIn, layers.org) === true;
  // D13: a manager's own Personal device skips sign-in unless the org forces it; a door cannot.
  if (layers.facts?.boundManager && !orgForcesSignIn)
    out.staffSignIn = { value: false, source: 'device', because: 'staff.bound_manager' };
}

/** Every field's effective value, where it came from, why, and what holds it. Pure. */
export function resolve(layers: ResolveLayers, derived: DerivedSettings): ResolvedSettings {
  const out = Object.fromEntries(
    FIELD_KEYS.map((key) => [key, resolveField(key, derived[key], layers)]),
  ) as ResolvedSettings;
  applyFacts(out, layers);
  return out;
}

/** The fields whose lists share nothing across levels: a readiness error, not a door. */
export const emptyIntersections = (resolved: ResolvedSettings): FieldKey[] =>
  FIELD_KEYS.filter((k) => resolved[k].because === 'accepted.none');
