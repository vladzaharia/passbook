import type { ScreenKind } from './contracts/scan-settings-base.ts';
import type { ScanBecause } from './contracts/scan-settings-because.ts';

/** What the plan includes: the entitlement keys a derived default reads. */
export interface DerivePlan {
  /** `scanning.desk` */
  desk: boolean;
  /** `scanning.approvals` (Test mode waives it before it gets here) */
  approvals: boolean;
  /** `scanning.staff` above zero */
  staff: boolean;
  /** `nfc.tags` */
  nfcTags: boolean;
  /** The plan includes Greenlight. */
  greenlight: boolean;
}

/** What the device reported. `null` is "has not reported", never "has none". */
export interface DeriveDevice {
  kind: ScreenKind | null;
  camera: boolean | null;
  /** The device's own NFC. */
  nfc: boolean | null;
  /** A hand-held's barcode engine. */
  barcode: boolean | null;
  /** An external reader that is connected, by what it reads. */
  externalReader: 'nfc' | 'barcode' | null;
  width: number | null;
  /** The report carries its screens (`displays`). */
  displays: boolean;
}

/** What the door admits and who works it. Counts only: no names. */
export interface DeriveDoor {
  templates: number;
  /** An event adds its passes for its window. */
  event: boolean;
  /** The org has opening hours set. */
  orgHours: boolean;
  /** Staff with a PIN at this door. Badge-only staff do not count: sign-in is by PIN. */
  staffWithPins: number;
  /** Managers on duty. */
  managers: number;
  /** The device is Personal and bound to a manager. */
  boundManager: boolean;
  capacity: boolean;
  /** The pass types' accepted codes narrow the door's. */
  templateCodes: boolean;
  /** The door's recipe (starting point) set this value. */
  recipeLetInAgain?: 'anyone' | 'manager' | 'never';
}

export interface DeriveInput {
  /** An admin scans with everything on (`ADMIN_SETTINGS`). */
  actor: 'staff' | 'admin';
  plan: DerivePlan;
  device: DeriveDevice;
  door: DeriveDoor;
  /** The org forces staff sign-in on. */
  orgForcesSignIn: boolean;
}

/**
 * A derived default. `value` is `undefined` when nothing is derived (inherit). `available: false`
 * means the hardware or plan lacks it: a stored value may not add it back ("turn off only").
 */
export interface Derived {
  value: unknown;
  because: ScanBecause;
  available: boolean;
  /** Capabilities with a choice: the values the hardware has, any of which a stored value may keep. */
  present?: readonly unknown[];
}
export type DeriveRow = (input: DeriveInput) => Derived;
