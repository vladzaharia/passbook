import type { Mode } from './contracts/common.ts';
import { ENTITLEMENT_PRESETS, type EntitlementPreset } from './contracts/entitlements/presets.ts';
import { entitledValue, entitlementDef } from './contracts/entitlements/registry.ts';
import { valuesInMode } from './contracts/entitlements/test-waivable.ts';
import type { ScanDeviceCapabilities, ScanSurface } from './contracts/scan-device.ts';
import type {
  DeviceTypeKey,
  DeviceTypeOption,
  DeviceTypeView,
} from './contracts/scan-device-type.ts';
import type { EntitlementValues } from './entitlement-impact.ts';
import { DEVICE_TYPES, type DeviceType } from './scan-roles.ts';
import { CONSOLE_MIN_HEIGHT, CONSOLE_MIN_WIDTH } from './scan-surfaces.ts';

/** The plan key each type needs (decision §3). Kiosk walk-in is a feature of a Kiosk, not a type. */
export const DEVICE_TYPE_KEY: Record<DeviceType, DeviceTypeKey | null> = {
  scanner: null,
  operator: 'scanning.desk',
  customer: 'scanning.display',
  kiosk: 'scanning.selfCheckIn',
  monitor: null,
};

/**
 * What a type shows when its plan lapses. Never more than before: an Operator drops to Scanner
 * behind the same sign-in; a Kiosk keeps its role (allowlist, network lock, native lock) and shows
 * the closed slate; a Customer screen keeps its role and shows a neutral idle screen.
 */
export const LAPSED_TYPE: Partial<
  Record<DeviceType, { view: DeviceType; screen: 'idle' | 'closed' | null }>
> = {
  operator: { view: 'scanner', screen: null },
  customer: { view: 'customer', screen: 'idle' },
  kiosk: { view: 'kiosk', screen: 'closed' },
};

/** The first plan on the ladder that includes the key; legacy and developer are not offered. */
function includedFrom(key: DeviceTypeKey): EntitlementPreset | null {
  const presets = entitlementDef(key).presets;
  for (const id of ENTITLEMENT_PRESETS) {
    if (id === 'legacy' || id === 'developer' || id === 'personal') continue;
    if (entitledValue(key, presets[id])) return id;
  }
  return null;
}

const READER_KINDS = new Set(['barcode', 'nfc', 'nfc-reader', 'keyboard', 'hid', 'serial']);
const OFF_STATES = new Set(['unavailable', 'error']);

/**
 * A camera or a reader: `true` found, `false` reported none, `null` unknown. The report's `keyboard`
 * flag is always set by the web, so only a connected keyboard or wedge counts as a reader.
 */
function hasInput(c: ScanDeviceCapabilities): boolean | null {
  const hardware = c.hardware ?? [];
  const reader =
    c.nativeBarcode ||
    c.native?.nfc.available === true ||
    c.native?.keyboard.connected === true ||
    c.native?.externalReader?.connected === true ||
    (c.nfcReader !== undefined && c.nfcReader.state !== 'none') ||
    hardware.some((h) => READER_KINDS.has(h.kind) && !OFF_STATES.has(h.state));
  const camera =
    c.camera === 'available' ||
    c.native?.camera.available === true ||
    hardware.some((h) => h.kind === 'camera' && !OFF_STATES.has(h.state));
  if (reader || camera) return true;
  return c.camera === 'unknown' && !c.native ? null : false;
}

function capabilityOption(
  type: DeviceType,
  capabilities: ScanDeviceCapabilities | null,
): DeviceTypeOption {
  if (type === 'operator') {
    if (
      capabilities &&
      (capabilities.width < CONSOLE_MIN_WIDTH || capabilities.height < CONSOLE_MIN_HEIGHT)
    )
      return { type, allowed: true, fallback: 'scanner', reason: 'operator-too-small' };
    return capabilities
      ? { type, allowed: true }
      : { type, allowed: true, reason: 'capability-unknown' };
  }
  if (type !== 'scanner' && type !== 'kiosk') return { type, allowed: true };
  const input = capabilities ? hasInput(capabilities) : null;
  if (input === false) return { type, allowed: false, reason: 'no-input' };
  return input === null
    ? { type, allowed: true, reason: 'capability-unknown' }
    : { type, allowed: true };
}

/**
 * Every type with whether this device may take it. Plan is a hard gate (`reason: 'plan'`, with the
 * first plan and the add-on that include it); capability is soft but for `no-input`. Test mode
 * waives the plan keys the org holds (`valuesInMode`). `operator-too-small` is a preview: the device
 * tests its width live. `addonFor` names the catalog add-on that sells a key, when one does.
 */
export function deviceTypeOptions(
  entitlements: EntitlementValues,
  mode: Mode,
  capabilities: ScanDeviceCapabilities | null,
  addonFor?: (key: DeviceTypeKey) => string | null | undefined,
): DeviceTypeOption[] {
  const values = valuesInMode(entitlements, mode);
  return DEVICE_TYPES.map((type) => {
    const key = DEVICE_TYPE_KEY[type];
    if (key && !entitledValue(key, values[key])) {
      const addonId = addonFor?.(key);
      return {
        type,
        allowed: false,
        reason: 'plan',
        key,
        includedFrom: includedFrom(key),
        ...(addonId ? { addonId } : {}),
      };
    }
    return capabilityOption(type, capabilities);
  });
}

/** What a device of this stored type shows under the plan it has now. */
export function typeView(
  type: DeviceType,
  entitlements: EntitlementValues,
  mode: Mode,
): DeviceTypeView {
  const key = DEVICE_TYPE_KEY[type];
  const lapsed = LAPSED_TYPE[type];
  if (!key || !lapsed || entitledValue(key, valuesInMode(entitlements, mode)[key])) return { type };
  return { type: lapsed.view, suspended: { key, includedFrom: includedFrom(key) } };
}

/** The old layout list, derived for code that still reads `allowedSurfaces` (#631, #633) until T2. */
export const allowedSurfacesOf = (options: readonly DeviceTypeOption[]): ScanSurface[] =>
  options.some((o) => o.type === 'operator' && o.allowed) ? ['phone', 'operator'] : ['phone'];
