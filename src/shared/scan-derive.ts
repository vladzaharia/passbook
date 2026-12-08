import { type ScannerSettings, ScannerSettingsSchema } from './contracts/scan.ts';
import type { ScanBecause } from './contracts/scan-settings-because.ts';
import type { DeriveDevice, Derived, DeriveInput, DeriveRow } from './scan-derive-types.ts';
import {
  FIELD_KEYS,
  type FieldKey,
  isFieldKey,
  SCAN_FIELDS,
  strictestOf,
} from './scan-field-orders.ts';
import { CONSOLE_MIN_WIDTH } from './scan-surfaces.ts';

export type {
  DeriveDevice,
  DeriveDoor,
  Derived,
  DeriveInput,
  DerivePlan,
} from './scan-derive-types.ts';

/**
 * The derive table (DIRECTION §6): one row per field, from the plan, the device and the door.
 * Today's `DEFAULT_SETTINGS`, `CREATION_SETTINGS` and `ADMIN_SETTINGS` (`modules/scan`) are the
 * rows read at `BASELINE_INPUT`, `CREATION_INPUT` and `ADMIN_INPUT`; a test pins them. A stored
 * value may remove a derived capability, never add one the hardware or plan lacks
 * (`applyStored`). `LOCKED_SETTINGS` is not here: it is the posture when parsing fails.
 */
const got = (value: unknown, because: ScanBecause, available = true): Derived => ({
  value,
  because,
  available,
});
const unset: DeriveRow = () => got(undefined, 'baseline');
const fixed =
  (value: unknown): DeriveRow =>
  () =>
    got(value, 'baseline');

/** The device's report as a yes, a no or "not yet" for one kind of hardware. */
const reported = (has: boolean | null): ScanBecause =>
  has === null ? 'device.unknown' : has ? 'device.reported' : 'device.missing';

/** Whether the device has NFC, built in or external: `null` while it has not reported. */
const hasNfc = ({ nfc, externalReader }: DeriveDevice): boolean | null =>
  nfc || externalReader === 'nfc' ? true : nfc;

/**
 * The reader the hardware suggests. `present` lists every reader it has, so a stored choice among
 * them stands. Unknown hardware reads as available, like the camera: a stored reader survives
 * until the device reports.
 */
const readerRow: DeriveRow = ({ device }) => {
  const present = [
    ...(device.barcode || device.externalReader === 'barcode' ? ['barcode'] : []),
    ...(hasNfc(device) ? ['nfc'] : []),
  ];
  const first = device.barcode
    ? 'barcode'
    : device.externalReader === 'nfc'
      ? 'nfc'
      : device.externalReader === 'barcode'
        ? 'barcode'
        : device.nfc
          ? 'nfc'
          : null;
  if (first) return { ...got(first, 'device.reported'), present };
  const known = device.barcode === false && device.nfc === false;
  return got('none', known ? 'device.missing' : 'device.unknown', !known);
};

const nfcRow: DeriveRow = ({ device }) => {
  const has = hasNfc(device);
  return has === null
    ? got(undefined, 'device.unknown')
    : got(has ? 'on' : 'off', reported(has), has);
};

const greenlightRow: DeriveRow = ({ plan }) =>
  got(plan.greenlight, plan.greenlight ? 'plan.included' : 'plan.missing', plan.greenlight);

const helpRow: DeriveRow = ({ door }) =>
  got(true, door.managers > 0 ? 'help.managers' : 'help.admins');

const cameraRow: DeriveRow = ({ device }) =>
  device.camera === null
    ? got(undefined, 'device.unknown')
    : got(device.camera ? 'on' : 'off', reported(device.camera), device.camera);

const tagsRow: DeriveRow = ({ plan, device }) => {
  if (!plan.nfcTags) return got(undefined, 'plan.missing', false);
  const nfc = hasNfc(device);
  return got(undefined, reported(nfc), nfc !== false);
};

const photoRow: DeriveRow = ({ device }) => {
  if (device.kind === null) return got(undefined, 'baseline');
  const staff = device.kind === 'scanner' || device.kind === 'operator';
  return got(staff, staff ? 'type.staff' : 'type.guest');
};

const staffSignInRow: DeriveRow = ({ orgForcesSignIn, plan, door }) => {
  if (orgForcesSignIn) return got(true, 'org.forced');
  if (door.boundManager) return got(false, 'staff.bound_manager');
  if (!plan.staff) return got(false, 'plan.missing', false);
  if (door.staffWithPins > 0) return got(true, 'staff.pins');
  return got(false, 'staff.none');
};

const approvalsRow: DeriveRow = ({ plan, door }) => {
  if (!plan.approvals) return got(undefined, 'plan.missing', false);
  return got('managers', door.managers > 0 ? 'approvals.managers' : 'approvals.admins');
};

const admitsRow: DeriveRow = ({ door }) =>
  got(
    undefined,
    door.event ? 'admits.event' : door.templates > 0 ? 'admits.templates' : 'baseline',
  );

const hoursRow: DeriveRow = ({ door }) =>
  got(undefined, door.event ? 'hours.event' : door.orgHours ? 'hours.org' : 'hours.always');

const hardLimitRow: DeriveRow = ({ door }) =>
  got(undefined, door.capacity ? 'areas.capacity' : 'areas.none');

/** Every field has a row; a field with nothing to derive reads `unset`. */
export const SCAN_DERIVE: Readonly<Record<FieldKey, DeriveRow>> = {
  flow: ({ actor }) => got(actor === 'admin' ? 'choose' : 'auto', 'baseline'),
  defaultAction: fixed(null),
  reader: readerRow,
  nfc: nfcRow,
  typed: fixed('on'),
  greenlight: greenlightRow,
  help: helpRow,
  direction: unset,
  acceptAllTemplates: admitsRow,
  offline: fixed(false),
  whenOffline: unset,
  noteSuggestions: unset,
  lookup: fixed(true),
  lookupLimit: unset,
  identify: unset,
  camera: cameraRow,
  photo: photoRow,
  signInRole: ({ actor }) => got(actor === 'admin' ? 'desk' : 'door', 'baseline'),
  staffSignIn: staffSignInRow,
  approvals: approvalsRow,
  letInAgain: ({ door }) =>
    door.recipeLetInAgain
      ? got(door.recipeLetInAgain, 'session.recipe')
      : got('anyone', 'baseline'),
  tags: tagsRow,
  tagAssign: unset,
  tagAssignAll: unset,
  tagTypes: unset,
  tagConfirmBasic: unset,
  tagRecordAge: unset,
  tagChoose: unset,
  badgeIn: unset,
  admission: unset,
  validity: hoursRow,
  hardLimit: hardLimitRow,
  dailyAmount: fixed(null),
  undoWindow: unset,
  sound: unset,
  buddy: unset,
  appearance: unset,
  monitorAudience: unset,
  resultFrame: unset,
  arrangement: ({ device }) => got(undefined, device.displays ? 'display.reported' : 'baseline'),
  acceptedCodes: ({ door }) => got(undefined, door.templateCodes ? 'template.codes' : 'baseline'),
  scenes: unset,
  preset: unset,
  readerEdge: unset,
  dwell: unset,
  modules: unset,
  verdict: unset,
  brightness: unset,
  welcome: unset,
  refusedLine: unset,
  verdictWords: unset,
  greet: unset,
  showReady: unset,
  showDraft: unset,
};

export const deriveField = (key: FieldKey, input: DeriveInput): Derived => SCAN_DERIVE[key](input);

export const deriveAll = (input: DeriveInput): Record<FieldKey, Derived> =>
  Object.fromEntries(FIELD_KEYS.map((key) => [key, deriveField(key, input)])) as Record<
    FieldKey,
    Derived
  >;

/**
 * One stored value against a derived one. Turn off only for a capability: where the hardware or
 * plan lacks it, the derived (off) value stands; a stored off wins; another stored value stands
 * when the hardware has it (`present`) or has not reported yet, else the derived one applies. Other classes take the
 * stored value as given; `undefined` is unset and a stored `null` is a value.
 */
export function applyStored(key: FieldKey, derived: Derived, stored: unknown): unknown {
  const field = SCAN_FIELDS[key];
  if (stored === undefined) return derived.value;
  if (field.class !== 'capability' || !('off' in field)) return stored;
  if (!derived.available) return derived.value;
  if (stored === field.off || derived.because === 'device.unknown') return stored;
  if (derived.present) return derived.present.includes(stored) ? stored : derived.value;
  return derived.value === undefined ? stored : derived.value;
}

/** A value stored at one level (`org`, `session`, `device`, ...). */
export interface StoredLevel {
  level: string;
  value: unknown;
}

const intersectAll = (lists: readonly unknown[][]): unknown[] =>
  lists.reduce((acc, list) => acc.filter((v) => list.includes(v)));

/**
 * Derived against stored across levels, least specific first. A security field takes the strictest
 * stored value (`strictestOf`, or the intersection for a list), and the derived value only when
 * every level is unset. With `loosenAt: 'org'` (D13) the derived value is a floor: any level may
 * tighten it, and only the org's own value replaces it. Other classes: the most specific value
 * set, through `applyStored`.
 */
export function resolveStored(
  key: FieldKey,
  derived: Derived,
  stored: readonly StoredLevel[],
): unknown {
  const field = SCAN_FIELDS[key];
  const set = stored.filter((s) => s.value !== undefined);
  if (field.class !== 'security') return applyStored(key, derived, set.at(-1)?.value);
  if (set.length === 0) return derived.value;
  if ('intersect' in field) {
    return intersectAll(set.map((s) => s.value as unknown[]));
  }
  if ('loosenAt' in field) {
    const org = set.find((s) => s.level === field.loosenAt);
    const rest = set.filter((s) => s.level !== field.loosenAt).map((s) => s.value);
    return strictestOf(key, [org ? org.value : derived.value, ...rest]);
  }
  return strictestOf(
    key,
    set.map((s) => s.value),
  );
}

const NONE = {
  kind: null,
  camera: null,
  nfc: null,
  barcode: null,
  externalReader: null,
  width: null,
  displays: false,
} as const satisfies DeriveDevice;

/** Nothing known: a new scanner before it reports. Reads as `DEFAULT_SETTINGS`. */
export const BASELINE_INPUT: DeriveInput = {
  actor: 'staff',
  plan: {
    desk: false,
    approvals: false,
    staff: false,
    nfcTags: false,
    greenlight: false,
  },
  device: NONE,
  door: {
    templates: 0,
    event: false,
    orgHours: false,
    staffWithPins: 0,
    managers: 0,
    boundManager: false,
    capacity: false,
    templateCodes: false,
  },
  orgForcesSignIn: false,
};
/** A door created in the Console: a staff device, so photos show. Reads as `CREATION_SETTINGS`. */
export const CREATION_INPUT: DeriveInput = {
  ...BASELINE_INPUT,
  device: { ...NONE, kind: 'scanner' },
};
/** An admin scans with everything on. Reads as `ADMIN_SETTINGS`. */
export const ADMIN_INPUT: DeriveInput = { ...BASELINE_INPUT, actor: 'admin' };

/** The `ScannerSettings` a derive input reads as: each simple stored field with a derived value. */
export function derivedSettings(input: DeriveInput): ScannerSettings {
  const out: Record<string, unknown> = {};
  for (const key of FIELD_KEYS) {
    const path = SCAN_FIELDS[key].stored[0];
    const value = deriveField(key, input).value;
    if (path && path in ScannerSettingsSchema.shape && value !== undefined) out[path] = value;
  }
  return out as ScannerSettings;
}

export type ProposedType = 'scanner' | 'operator' | 'customer' | 'kiosk';

/**
 * The type a device is proposed on joining (never a type the plan lacks): a guest join code
 * gives its own; a camera on a narrow screen is a Scanner; a wide screen or no camera an Operator.
 */
export function proposeType(
  input: Pick<DeriveInput, 'plan'> & { device: Pick<DeriveDevice, 'camera' | 'width'> },
  guest?: 'customer' | 'kiosk',
): { type: ProposedType; because: ScanBecause } {
  if (guest) return { type: guest, because: 'type.proposed_guest' };
  const { camera, width } = input.device;
  const wide = width !== null && width >= CONSOLE_MIN_WIDTH;
  if ((wide || camera === false) && input.plan.desk)
    return { type: 'operator', because: 'type.proposed_operator' };
  return { type: 'scanner', because: 'type.proposed_scanner' };
}

export { isFieldKey };
