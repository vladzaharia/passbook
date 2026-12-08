/**
 * One registry of scanner setting fields (DIRECTION §6, §7, D5): the class of each field and, for
 * a security field, the order its values run from weakest to strictest. The resolver reads it
 * (`scan-resolve.ts`); nothing else decides how levels combine.
 *
 * - capability: the hardware or plan decides; a stored value may only turn it off.
 * - preference: the most specific level wins.
 * - exposure: the most specific level wins, within the plan and staff ceiling. Its order runs from
 *   most exposed to least; a ceiling caps a value at the ceiling's rank, never raises it.
 * - security: the strictest value across all levels wins, by the field's order.
 *
 * Constraints (D5): `acceptedCodes` and `tagTypes` intersect instead of ordering, and a session
 * override replaces a whole group, never a single path of it.
 *
 * Derived against stored (`resolveStored`, `scan-derive.ts`): on a security field the derived value
 * applies only when every level is unset; otherwise the strictest stored value wins. `loosenAt: 'org'`
 * (D13): the derived value is a floor that any level may tighten, and only the org's own value may
 * lower it. `doorOnly` (D6): admission is set at the org (default) or the door; the door's value wins,
 * a device level is refused, and the value differs per door on purpose, so it is not strictest-wins.
 * `scan.*` keys are org-level.
 */
export const FIELD_CLASSES = ['capability', 'preference', 'exposure', 'security'] as const;
export type FieldClass = (typeof FIELD_CLASSES)[number];

type Value = string | boolean | null;

export interface FieldEntry {
  class: FieldClass;
  /** Stored settings paths the field owns, as `ScannerSettingsSchema` and the `scan.*` org keys name them. */
  stored: readonly string[];
  /** Security: weakest first, a later value is stricter. Exposure: most exposed first. */
  order?: readonly Value[];
  /** Security: values merge by intersection, not by order. */
  intersect?: true;
  /** Capability: the stored value that turns it off. */
  off?: Value;
  /** Security: numbers merge by the smallest value (a shorter window is stricter). */
  min?: true;
  /** With `min`: the smallest allowed value, which an unreadable stored value resolves to. */
  smallest?: number;
  /** Security: the derived value is a floor; only this level may lower it (D13). */
  loosenAt?: 'org';
  /** Set at the door (or the org default) only; the most specific level wins (D6). */
  doorOnly?: true;
  /** A session override replaces every path of the group, never a part of it. */
  replacesGroup: boolean;
}

const entry = (
  cls: FieldClass,
  stored: string | readonly string[],
  more: Partial<Omit<FieldEntry, 'class' | 'stored'>> = {},
): FieldEntry => {
  const paths = typeof stored === 'string' ? [stored] : stored;
  return { class: cls, stored: paths, replacesGroup: paths.length > 1, ...more };
};
const capability = (stored: string | readonly string[], off?: Value) =>
  entry('capability', stored, off === undefined ? {} : { off });
const preference = (stored: string | readonly string[]) => entry('preference', stored);
const exposure = (stored: string, order: readonly Value[]) => entry('exposure', stored, { order });
const doorOnly = (e: FieldEntry): FieldEntry => ({ ...e, doorOnly: true });
const security = (stored: string | readonly string[], order: readonly Value[]) =>
  entry('security', stored, { order });

/** Keyed by group key, the name the settings view and a draft share. */
export const SCAN_FIELDS = {
  // Staff kinds: input
  flow: preference('flow'),
  defaultAction: preference('defaultActionId'),
  reader: capability('reader', 'none'),
  nfc: capability('nfc', 'off'),
  typed: capability('typed', 'off'),
  greenlight: capability('greenlight', false),
  help: preference('help'),
  direction: preference('direction'),
  acceptAllTemplates: security('acceptAllTemplates', [true, false]),
  offline: security('offline', [true, false]),
  whenOffline: security('whenOffline', ['decide', 'list', 'stop']),
  noteSuggestions: preference('scan.noteSuggestions'),
  lookup: exposure('lookup', [true, false]),
  lookupLimit: preference('scan.lookupsPerHour'),
  // Staff kinds: identify
  identify: exposure('identify', ['default', 'allowed', 'off']),
  camera: capability('camera', 'off'),
  photo: preference('showPhoto'),
  signInRole: security('roleWithoutSignIn', ['desk', 'door']),
  staffSignIn: { ...security('staffSignIn', [false, true]), loosenAt: 'org' },
  approvals: security('approvals', ['desk', 'managers']),
  letInAgain: security('letInAgain', ['anyone', 'manager', 'never']),
  // On or off by plan and device only: nothing is stored. The tag policy below is security.
  tags: capability([]),
  tagAssign: security('tags.assign', ['desk', 'manager', 'never']),
  tagAssignAll: security('tags.assignAll', ['desk', 'manager', 'never']),
  tagTypes: entry('security', 'tags.types', { intersect: true }),
  tagConfirmBasic: security('tags.confirmBasic', ['none', 'staff', 'manager']),
  tagRecordAge: entry('security', 'tags.offlineRecordMaxAge', { min: true, smallest: 30 }),
  tagChoose: preference('tags.chooseSeconds'),
  badgeIn: security('scan.badges.enabled', [false, true]),
  // Staff kinds: timing and screen
  admission: doorOnly(preference('checkIn.mode')),
  validity: doorOnly(
    preference([
      'checkIn.eventId',
      'checkIn.validFrom',
      'checkIn.validUntil',
      'checkIn.durationMinutes',
      'checkIn.durationFrom',
      'checkIn.days',
    ]),
  ),
  hardLimit: security('hardLimit', [false, true]),
  dailyAmount: doorOnly(preference('dailyAmount')),
  undoWindow: preference('scan.undoWindowMinutes'),
  sound: preference('sound'),
  buddy: preference('display.customer.buddy'),
  appearance: preference('appearance'),
  monitorAudience: exposure('monitorAudience', ['staff', 'public']),
  resultFrame: preference('resultFrame'),
  arrangement: capability('display.arrangement'),
  acceptedCodes: entry('security', 'checkIn.acceptedCodes', { intersect: true }),
  // Customer screen (Marquee) and kiosk
  scenes: preference('display.customer.scenes'),
  preset: preference('display.customer.preset'),
  readerEdge: preference('display.customer.readerEdge'),
  dwell: preference('display.customer.dwell'),
  modules: preference('display.customer.modules'),
  verdict: preference('display.customer.verdict'),
  brightness: preference('display.customer.brightness'),
  welcome: preference('customer.welcome'),
  refusedLine: preference('customer.refusedLine'),
  verdictWords: preference('customer.verdict.words'),
  greet: preference('customer.greet'),
  showReady: preference('customer.showReady'),
  showDraft: preference('customer.showDraft'),
} as const satisfies Record<string, FieldEntry>;

export type FieldKey = keyof typeof SCAN_FIELDS;
export const FIELD_KEYS = Object.keys(SCAN_FIELDS) as FieldKey[];

export const fieldClass = (key: FieldKey): FieldClass => SCAN_FIELDS[key].class;
export const isFieldKey = (key: string): key is FieldKey => Object.hasOwn(SCAN_FIELDS, key);

/** A value's rank in a field's order: 0 is weakest (most exposed). -1 when the order does not know it. */
const rankOf = (field: FieldEntry, value: unknown): number =>
  (field.order as readonly unknown[] | undefined)?.indexOf(value) ?? -1;

/**
 * The strictest of the values set across levels. An unknown value is stricter than any known one
 * (a stored value this build cannot read never opens a door); `undefined` means unset and is
 * skipped. Intersecting fields (`acceptedCodes`) have no order and are merged by the resolver. On an
 * exposure field it is the least exposed value.
 */
export function strictestOf(key: FieldKey, values: readonly unknown[]): unknown {
  const field: FieldEntry = SCAN_FIELDS[key];
  const set = values.filter((v) => v !== undefined);
  if (field.class === 'security' && field.min) {
    // An unreadable value fails closed: the smallest allowed window.
    if (set.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return field.smallest;
    const nums = set as number[];
    return nums.length ? Math.min(...nums) : undefined;
  }
  if (!field.order) throw new Error(`${key} has no order`);
  let held: unknown;
  let heldRank = -2;
  for (const value of set) {
    const rank = rankOf(field, value);
    const effective = rank === -1 ? field.order.length : rank;
    if (effective > heldRank) {
      held = value;
      heldRank = effective;
    }
  }
  return held;
}

/** Whether `value` is at least as strict as `than`, for a security field with an order. */
export const atLeastAsStrict = (key: FieldKey, value: unknown, than: unknown): boolean =>
  strictestOf(key, [value, than]) === value;
