/**
 * One registry of scanner setting fields (DIRECTION §6, §7, D5): the class of each field and, for
 * a security field, the order its values run from weakest to strictest. The resolver reads it
 * (`scan-resolve.ts`); nothing else decides how levels combine.
 *
 * - capability: the hardware or plan decides; a stored value may only turn it off.
 * - preference: the most specific level wins.
 * - exposure: the most specific level wins, within the plan and staff ceiling.
 * - security: the strictest value across all levels wins, by the field's order.
 *
 * Constraints (D5): `acceptedCodes` intersects instead of ordering, and a session override
 * replaces a whole group, never a single path of it.
 */
export const FIELD_CLASSES = ['capability', 'preference', 'exposure', 'security'] as const;
export type FieldClass = (typeof FIELD_CLASSES)[number];

type Value = string | boolean | null;

export interface FieldEntry {
  class: FieldClass;
  /** Stored settings paths the field owns, as `ScannerSettingsSchema` and the `scan.*` org keys name them. */
  stored: readonly string[];
  /** Security: weakest first. A later value is stricter. */
  order?: readonly Value[];
  /** Security: values merge by intersection, not by order. */
  intersect?: true;
  /** Capability: the stored value that turns it off. */
  off?: Value;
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
const exposure = (stored: string | readonly string[]) => entry('exposure', stored);
const security = (stored: string | readonly string[], order: readonly Value[]) =>
  entry('security', stored, { order });

/** Keyed by group key, the name the settings view and a draft share. */
export const SCAN_FIELDS = {
  // Staff kinds: input
  flow: preference('flow'),
  defaultAction: preference('defaultActionId'),
  reader: capability('reader', 'none'),
  direction: preference('direction'),
  acceptAllTemplates: security('acceptAllTemplates', [true, false]),
  offline: security('offline', [true, false]),
  whenOffline: security('whenOffline', ['decide', 'list', 'stop']),
  noteSuggestions: preference('scan.noteSuggestions'),
  lookup: exposure('lookup'),
  lookupLimit: preference('scan.lookupsPerHour'),
  // Staff kinds: identify
  identify: exposure('identify'),
  camera: capability('camera', 'off'),
  photo: preference('showPhoto'),
  signInRole: security('roleWithoutSignIn', ['desk', 'door']),
  staffSignIn: security('staffSignIn', [false, true]),
  approvals: exposure('approvals'),
  letInAgain: security('letInAgain', ['anyone', 'manager', 'never']),
  tags: capability('tags'),
  // Staff kinds: timing and screen
  admission: preference('checkIn.mode'),
  validity: preference([
    'checkIn.eventId',
    'checkIn.validFrom',
    'checkIn.validUntil',
    'checkIn.durationMinutes',
    'checkIn.durationFrom',
    'checkIn.days',
  ]),
  hardLimit: security('hardLimit', [false, true]),
  dailyAmount: preference('dailyAmount'),
  undoWindow: preference('scan.undoWindowMinutes'),
  sound: preference('sound'),
  buddy: preference('display.customer.buddy'),
  appearance: preference('appearance'),
  monitorAudience: exposure('monitorAudience'),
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

/** A value's rank in a security field's order: 0 is weakest. -1 when the order does not know it. */
const rankOf = (field: FieldEntry, value: unknown): number =>
  (field.order as readonly unknown[] | undefined)?.indexOf(value) ?? -1;

/**
 * The strictest of the values set across levels. An unknown value is stricter than any known one
 * (a stored value this build cannot read never opens a door); `undefined` means unset and is
 * skipped. Intersecting fields (`acceptedCodes`) have no order and are merged by the resolver.
 */
export function strictestOf(key: FieldKey, values: readonly unknown[]): unknown {
  const field: FieldEntry = SCAN_FIELDS[key];
  if (field.class !== 'security' || !field.order) throw new Error(`${key} has no order`);
  const set = values.filter((v) => v !== undefined);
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
