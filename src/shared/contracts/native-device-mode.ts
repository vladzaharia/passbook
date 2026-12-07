import { z } from 'zod';
import type { DEVICE_TYPES } from '../scan-roles.ts';
import { DEVICE_MODE_PROFILES } from './native-device-policy.ts';
import type { NativeLockSchema } from './scan-device.ts';
import {
  DeviceTypeSchema,
  DeviceTypeUnauthorizedSchema,
  ScanDeviceTypeSchema,
} from './scan-device-type.ts';

/**
 * Device modes in the native shell (wire v2, features `deviceMode` and `power`). The shell, not the
 * page, decides the mode: it reads the stored type itself (`GET /scan/device/type`, device cookie,
 * app origin only) and applies `DEVICE_MODE_PROFILES`. No page message carries a type, a lock
 * request or a profile, so a compromised page cannot enter or release a lock.
 *
 * Shell rules (not schema-checkable):
 * - `lock` and `lockSupport` come from the OS (Guided Access status, the lock-task state), read
 *   when sent, never from the shell's memory of what it asked for.
 * - `deviceMode`, `lockChanged` and `power` go to the `/scan` main frame of the app origin only: no
 *   secondary WebView, no other frame, no other origin.
 * - Feature negotiation (`hello`, `ready`, `capabilities`) never relaxes the active profile: a
 *   profile changes only by a device-mode read.
 * - Recovery for a 401 without a valid `reason` (or with `removed`): the lock stays, the page shows
 *   "Removed. Ask staff." and staff re-pair at the device with a pairing code.
 */

const Id = z.string().min(1).max(100);
const Version = z.literal(2).optional();

/**
 * How the shell holds the screen. `guided` is Guided Access started by hand (unmanaged iPad), `asam`
 * Autonomous Single App Mode or MDM Single App Mode (supervised iPad), `pinned` Android screen
 * pinning, `lockTask` Android lock task under a device owner.
 */
export const DEVICE_MODE_LOCKS = ['none', 'guided', 'asam', 'pinned', 'lockTask'] as const;
export const DeviceModeLockSchema = z.enum(DEVICE_MODE_LOCKS);
export type DeviceModeLock = z.infer<typeof DeviceModeLockSchema>;

/**
 * Whether the shell can lock on this device: `auto` silently (supervised or device owner), `manual`
 * only by staff (Guided Access, pinning), `none` not at all (pinning off, no entitlement). The
 * admin picker warns on `manual` and `none` for a locking type ("Not locked", "Cannot lock").
 */
export const DEVICE_MODE_LOCK_SUPPORT = ['auto', 'manual', 'none'] as const;
export const DeviceModeLockSupportSchema = z.enum(DEVICE_MODE_LOCK_SUPPORT);
export type DeviceModeLockSupport = z.infer<typeof DeviceModeLockSupportSchema>;

/** The `lock` the device report carries (`NativeLockSchema`): none, manual, pinned or managed. */
export function reportedLock(lock: DeviceModeLock): z.infer<typeof NativeLockSchema> {
  if (lock === 'guided') return 'manual';
  if (lock === 'asam' || lock === 'lockTask') return 'managed';
  return lock;
}

/** Why a `deviceMode` event has `ok: false`. */
export const DEVICE_MODE_CODES = [
  'UNSUPPORTED',
  'NO_CREDENTIAL',
  'READ_FAILED',
  'UNKNOWN_TYPE',
  'LOCK_FAILED',
] as const;
export const DeviceModeCodeSchema = z.enum(DEVICE_MODE_CODES);

/** Page to shell. A hint to re-read now; it carries nothing the shell trusts. */
export const NativeDeviceModeOpSchema = z.strictObject({
  version: Version,
  op: z.literal('deviceMode'),
  id: Id,
});

/**
 * Shell to page. Sent after the shell's own authenticated read, at launch, on the hint, on every
 * main-frame load, on foreground and every 5 minutes. `id` echoes the hint and is absent otherwise.
 * `ok: false` means the profile did not apply: `type` may be absent, and an unknown type from a
 * newer server arrives as `UNKNOWN_TYPE`. The page folds it into `applied {type, configEpoch, ok, reason}`.
 */
export const NativeDeviceModeEventSchema = z
  .object({
    version: Version,
    event: z.literal('deviceMode'),
    id: Id.optional(),
    type: DeviceTypeSchema.optional(),
    configEpoch: z.number().int().min(0).optional(),
    suspended: z.boolean().optional(),
    lock: DeviceModeLockSchema,
    lockSupport: DeviceModeLockSupportSchema,
    ok: z.boolean(),
    code: DeviceModeCodeSchema.optional(),
  })
  .refine((e) => !e.ok || (e.type !== undefined && e.configEpoch !== undefined), {
    message: 'ok needs type and configEpoch',
  })
  .refine((e) => e.ok === (e.code === undefined), { message: 'code only with ok false' });

/** Staff toggled Guided Access or unpinned: the page reports it, never acts on it. */
export const NativeLockChangedEventSchema = z.object({
  version: Version,
  event: z.literal('lockChanged'),
  lock: DeviceModeLockSchema,
  lockSupport: DeviceModeLockSupportSchema,
});

/** The device's heat, as the shell maps it. Absent means nominal. */
export const THERMAL_STATES = ['nominal', 'slow', 'off'] as const;
export const ThermalStateSchema = z.enum(THERMAL_STATES);
export type ThermalState = z.infer<typeof ThermalStateSchema>;

/** Battery, at most once a minute (the shell rate-limits; the page ignores a faster stream). A change of `thermalState` is sent at once. Without a battery reading `pct` and `charging` are absent (unknown, not 0%). */
export const NativePowerEventSchema = z.object({
  version: Version,
  event: z.literal('power'),
  pct: z.number().int().min(0).max(100).optional(),
  charging: z.boolean().optional(),
  thermalState: ThermalStateSchema.optional(),
});

/** The device and org the shell locked, persisted at lock time. */
export type LockedIdentity = { deviceId: string; orgId: string };

/** What the shell's own read returned: a type for a device, or a 401 with or without a reason. */
export type ModeRead =
  | {
      kind: 'type';
      deviceId: string;
      orgId: string;
      type: (typeof DEVICE_TYPES)[number];
      replaces?: string;
    }
  | {
      kind: 'unauthorized';
      reason?: 'unpaired' | 'removed';
      deviceId?: string;
      orgId?: string;
    }
  | { kind: 'failed' };

/**
 * The lock releases only on an authenticated read, for the device and org the shell locked, whose
 * stored type has a `leave` profile; or on a 401 with reason `unpaired` that carries the locked `deviceId` (and, when sent, `orgId`). The page shares the cookie
 * jar, so a read for another device (or with no locked identity to compare) never releases. A
 * network error, a 401 with `removed` or no reason, a lapsed plan or any page message keeps the lock.
 */
export function releasesLock(read: ModeRead, locked: LockedIdentity | null): boolean {
  if (read.kind === 'type') {
    return (
      locked !== null &&
      read.deviceId === locked.deviceId &&
      read.orgId === locked.orgId &&
      DEVICE_MODE_PROFILES[read.type].lock === 'leave'
    );
  }
  return (
    read.kind === 'unauthorized' &&
    read.reason === 'unpaired' &&
    locked !== null &&
    read.deviceId === locked.deviceId &&
    (read.orgId === undefined || read.orgId === locked.orgId)
  );
}

/**
 * The identity persisted at lock time. Once set it is never replaced while locked: a pairing into
 * another org (or another device) shows up as a read that does not match, and keeps the lock.
 * Only a release clears it; only an unlocked shell adopts the identity of a read.
 */
export function nextLockedIdentity(
  locked: LockedIdentity | null,
  read: { deviceId: string; orgId: string },
  entering: boolean,
): LockedIdentity | null {
  if (locked !== null) return locked;
  return entering ? { deviceId: read.deviceId, orgId: read.orgId } : null;
}

/**
 * Replacement rebind (kiosk lock recovery). A `type` read for a device D other than the locked X
 * rebinds the lock to `{deviceId: D, orgId: O}` only when `replaces === X` and the read's `orgId`
 * is the locked O. Nothing else rebinds: another mismatch, an `unauthorized` read or no locked
 * identity returns `locked` unchanged (foreign handling, wipe). Once rebound, D matches and the
 * rule no longer applies, so it fires at most once per replacement. After a rebind the read counts as
 * the new device's own read: the server's type decides the lock as for an in-place type switch (a
 * kiosk stays locked; a scanner or operator releases it with no wipe). `replaces === deviceId` never rebinds. The shell persists the new
 * identity atomically, then handles the read as a matching one.
 */
export function reboundIdentity(
  locked: LockedIdentity | null,
  read: ModeRead,
): LockedIdentity | null {
  if (
    locked === null ||
    read.kind !== 'type' ||
    read.deviceId === locked.deviceId ||
    read.replaces !== locked.deviceId ||
    read.orgId !== locked.orgId
  ) {
    return locked;
  }
  return { deviceId: read.deviceId, orgId: locked.orgId };
}

/**
 * Shell rule for the read: GET the app origin only, follow no redirect, accept no user-installed CA
 * for this origin. A 200 body must parse as `ScanDeviceTypeSchema`; a 401 must be problem+json that
 * parses as `DeviceTypeUnauthorizedSchema`. Everything else (redirect, other status, other body,
 * network error) is `failed` and keeps the lock.
 */
export function readModeResponse(res: {
  status: number;
  redirected: boolean;
  body: unknown;
}): ModeRead {
  if (res.redirected) return { kind: 'failed' };
  if (res.status === 200) {
    const ok = ScanDeviceTypeSchema.safeParse(res.body);
    return ok.success ? { kind: 'type', ...ok.data } : { kind: 'failed' };
  }
  if (res.status === 401) {
    const bad = DeviceTypeUnauthorizedSchema.safeParse(res.body);
    return bad.success
      ? {
          kind: 'unauthorized',
          reason: bad.data.reason,
          deviceId: bad.data.deviceId,
          orgId: bad.data.orgId,
        }
      : { kind: 'failed' };
  }
  return { kind: 'failed' };
}
