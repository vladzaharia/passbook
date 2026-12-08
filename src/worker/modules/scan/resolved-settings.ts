import { type ScannerSettings, ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import { AUTO } from '../../../shared/contracts/scanning-sessions-doors.ts';
import { FIELD_KEYS, SCAN_FIELDS } from '../../../shared/scan-field-orders.ts';
import { type RawSettings, resolve, withoutAuto } from '../../../shared/scan-resolve.ts';
import type { DeriveContext } from './derive-input.ts';
import { screenUnder, withOverrides } from './settings-patch.ts';

const SETTINGS_KEYS = new Set(Object.keys(ScannerSettingsSchema.shape));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** Sets a dotted path in place, copying each object on the way so no input is shared. */
function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  const last = parts.pop() as string;
  let at = target;
  for (const part of parts) {
    const next = isRecord(at[part]) ? { ...(at[part] as Record<string, unknown>) } : {};
    at[part] = next;
    at = next;
  }
  if (value === undefined) delete at[last];
  else at[last] = value;
}

/** A device's overrides: as stored for the resolver (`auto` stripped), and as validated for the readability check. */
export interface DeviceLayer {
  raw: RawSettings;
  parsed: RawSettings;
}

/**
 * A session's effective `ScannerSettings`, with a device's overrides, through the resolver. Null
 * when the stored blob does not read: the caller's locked posture applies. A field no level stores
 * takes the derived value (`derive`): the context is required so a caller cannot skip it.
 */
export function resolveScannerSettings(
  session: unknown,
  device: DeviceLayer | undefined,
  derive: DeriveContext,
): ScannerSettings | null {
  // A stored `auto` reads as unset (derive here), so it neither locks the read nor reaches the parse.
  const sessionRaw: RawSettings = isRecord(session) ? withoutAuto(session) : {};
  // The device over the session, as every write of a device's settings merges them (C2).
  const merged = device ? withOverrides(sessionRaw, device.parsed) : { ...sessionRaw };
  // A required field the session stored as `auto` takes its derived value, so it neither locks the read nor fails the parse. A field never stored still locks.
  for (const key of FIELD_KEYS) {
    const { stored, replacesGroup } = SCAN_FIELDS[key];
    const [path] = stored;
    const value = derive.derived[key].value;
    if (
      path &&
      !replacesGroup &&
      isRecord(session) &&
      session[path] === AUTO &&
      merged[path] === undefined &&
      value !== undefined
    )
      merged[path] = value;
  }
  // A level this build cannot read is locked as a whole, never resolved around.
  if (!ScannerSettingsSchema.safeParse(merged).success) return null;
  // A device's `display` replaces the session's, except the session's Screen group under it.
  const { display: _replaced, ...withoutDisplay } = sessionRaw;
  const under = device ? screenUnder(sessionRaw, device.raw) : undefined;
  const sessionLayer =
    device && 'display' in device.raw
      ? { ...withoutDisplay, ...(under ? { display: { customer: under } } : {}) }
      : sessionRaw;
  const resolved = resolve(
    { session: sessionLayer, device: device?.raw, facts: derive.facts },
    derive.derived,
  );
  const out = structuredClone(merged);
  for (const key of FIELD_KEYS) {
    const { stored, replacesGroup } = SCAN_FIELDS[key];
    const { value } = resolved[key];
    if (value === undefined) continue;
    for (const path of stored) {
      if (!SETTINGS_KEYS.has(path.split('.')[0] as string)) continue;
      setPath(out, path, replacesGroup ? (value as Record<string, unknown>)[path] : value);
    }
  }
  const parsed = ScannerSettingsSchema.safeParse(out);
  return parsed.success ? parsed.data : null;
}
