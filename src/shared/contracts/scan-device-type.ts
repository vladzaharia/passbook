import { z } from 'zod';
import { DEVICE_TYPES } from '../scan-roles.ts';
import { IdSchema, OrgIdSchema, ProblemSchema, TimestampSchema } from './common.ts';
import { EntitlementPresetSchema } from './entitlements/presets.ts';
import { BrandingImageSchema, OrgBrandingSchema } from './orgs.ts';

/**
 * The admin-set device type: one view on one paired credential (`columnsOf`/`typeOf` in
 * `scan-roles.ts` map it onto `device_role` and `surface`). Changed only from the console or the API.
 */
export const DeviceTypeSchema = z.enum(DEVICE_TYPES);

/** The plan key a gated type needs; Scanner and Monitor need none beyond `scanning.devices`. */
export const DeviceTypeKeySchema = z.enum([
  'scanning.desk',
  'scanning.display',
  'scanning.selfCheckIn',
]);
export type DeviceTypeKey = z.infer<typeof DeviceTypeKeySchema>;

/**
 * Why an option is refused or qualified. `plan` refuses. `no-input` refuses Scanner and Kiosk on a
 * device that reported no camera and no reader. `operator-too-small` and `capability-unknown` allow.
 */
export const DeviceTypeReasonSchema = z.enum([
  'plan',
  'operator-too-small',
  'no-input',
  'capability-unknown',
]);
export type DeviceTypeReason = z.infer<typeof DeviceTypeReasonSchema>;

/** One entry of `allowedTypes`, from `deviceTypeOptions` (`scan-device-types.ts`). */
export const DeviceTypeOptionSchema = z.strictObject({
  type: DeviceTypeSchema,
  allowed: z.boolean(),
  /** What the device shows when it cannot render the type: a preview; the device decides live. */
  fallback: DeviceTypeSchema.optional(),
  reason: DeviceTypeReasonSchema.optional(),
  /** `reason: 'plan'`: the key the plan lacks, the first plan that includes it, the add-on that sells it. */
  key: DeviceTypeKeySchema.optional(),
  includedFrom: EntitlementPresetSchema.nullable().optional(),
  addonId: z.string().min(1).max(64).optional(),
});
export type DeviceTypeOption = z.infer<typeof DeviceTypeOptionSchema>;

export const DeviceTypeSuspendedSchema = z.strictObject({
  key: DeviceTypeKeySchema,
  includedFrom: EntitlementPresetSchema.nullable(),
});

/**
 * What the device shows. A lapsed plan never raises it: an Operator shows Scanner; a Kiosk (closed
 * slate) and a Customer screen (idle) keep their type with `suspended`. The stored type is unchanged.
 */
export const DeviceTypeViewSchema = z.strictObject({
  type: DeviceTypeSchema,
  suspended: DeviceTypeSuspendedSchema.optional(),
});
export type DeviceTypeView = z.infer<typeof DeviceTypeViewSchema>;

/** Why a device could not apply its type; it shows the closed slate. Narrow is not a failure. */
export const AppliedTypeFailureSchema = z.enum(['unknown-type', 'unsupported', 'error']);

/**
 * The device's answer to a type change, sent with the kiosk heartbeat and the Staff device report.
 * An Operator below `CONSOLE_MIN_WIDTH` sends `ok: true, fallback: 'scanner', reason: 'operator-too-small'`.
 */
export const AppliedTypeSchema = z
  .strictObject({
    type: DeviceTypeSchema,
    configEpoch: z.number().int().min(0),
    ok: z.boolean(),
    fallback: DeviceTypeSchema.optional(),
    reason: z.enum(['operator-too-small', ...AppliedTypeFailureSchema.options]).optional(),
  })
  .refine(
    (a) =>
      a.reason === 'operator-too-small'
        ? a.ok && a.type === 'operator' && a.fallback === 'scanner'
        : a.fallback === undefined && (a.reason === undefined || !a.ok),
    'Only a narrow Operator falls back, and it still applied; a failure is not ok.',
  );
export type AppliedType = z.infer<typeof AppliedTypeSchema>;

/** Pending (saved at) → Applied (device confirmed at) or Failed (reason). */
export const DeviceTypeStatusSchema = z.strictObject({
  state: z.enum(['pending', 'applied', 'failed']),
  requestedAt: TimestampSchema,
  appliedAt: TimestampSchema.nullable(),
  reason: AppliedTypeFailureSchema.nullable(),
  /** Queued offline scans refused on reconnect because they crossed the switch. */
  refusedOffline: z.number().int().min(0).optional(),
});

/** The type a device runs as and what it shows: on the session, the kiosk config and the heartbeat result. */
export const DeviceTypeStateSchema = z.object({
  /** Absent from an older server: read `typeOf(deviceRole, surface)`. An unknown type shows the closed slate and applies `{ok: false, reason: 'unknown-type'}`. */
  type: DeviceTypeSchema.optional(),
  view: DeviceTypeViewSchema.optional(),
});
/** On the device DTO, admin and workspace alike. */
export const DeviceTypeFieldsSchema = DeviceTypeStateSchema.extend({
  allowedTypes: z.array(DeviceTypeOptionSchema).max(DEVICE_TYPES.length).optional(),
  typeStatus: DeviceTypeStatusSchema.nullable().optional(),
});
/** What the server emits on every device: `type` and `view` are always present (only an older server omits them). */
export const DeviceTypeEmittedSchema = DeviceTypeFieldsSchema.extend({
  type: DeviceTypeSchema,
  view: DeviceTypeViewSchema,
});

/**
 * `GET /scan/device/type`: device cookie only, every type, no CSRF. `type` is the stored type, not
 * the view, so a lapsed Kiosk stays `kiosk` and the native lock holds.
 */
export const ScanDeviceTypeSchema = z
  .strictObject({
    /** The shell releases its lock only for the `deviceId` and `orgId` it locked (`releasesLock`). */
    deviceId: IdSchema,
    orgId: OrgIdSchema,
    type: DeviceTypeSchema,
    configEpoch: z.number().int().min(0),
    suspended: z.boolean(),
    /** The device cookie's CSRF secret, as `GET /scan/session` returns it: a kiosk may not read the session, so a reloaded one boots from this. Null for a bearer terminal. */
    csrfToken: z.string().nullable().optional(),
    /** A kiosk only: the brand a freshly paired one gets from `POST /scan/pair`, so a reloaded kiosk shows it too. */
    brand: z
      .strictObject({
        name: z.string(),
        accent: OrgBrandingSchema.shape.accent.unwrap().nullable(),
        logo: BrandingImageSchema.nullable(),
      })
      .optional(),
    /** Only on the device that replaced another, once the old one is revoked: the shell rebinds its lock when it equals the locked `deviceId`. */
    replaces: IdSchema.optional(),
  })
  .meta({
    description:
      'Never requires x-scan-type and never answers DEVICE_TYPE_CHANGED: it returns the stored type whatever the header says.',
  });
export type ScanDeviceType = z.infer<typeof ScanDeviceTypeSchema>;

/**
 * 401 from `GET /scan/device/type`, parsed by `readModeResponse` (`native-device-mode.ts`). The
 * shell follows no redirect and trusts only this body: problem+json, `code: SCANNER_REVOKED` and a
 * `reason`. Native releases its lock only on `unpaired` (the kiosk's Unpair). `removed` (an admin
 * revoke) keeps the lock and the page shows "Removed. Ask staff."; recovery is re-pairing at the
 * device. Anything else keeps the lock.
 */
export const DeviceTypeUnauthorizedSchema = ProblemSchema.extend({
  code: z.literal('SCANNER_REVOKED'),
  reason: z.enum(['unpaired', 'removed']),
  /** The revoked device. `unpaired` releases a lock only for the `deviceId` (and `orgId`, when sent) it locked. */
  deviceId: IdSchema,
  orgId: OrgIdSchema.optional(),
});

/** Every device request, native ones too, names the type it runs as. */
export const SCAN_TYPE_HEADER = 'x-scan-type';
export const ScanTypeHeadersSchema = z.object({ 'x-scan-type': DeviceTypeSchema.optional() }).meta({
  description:
    'Not required on GET /scan/device/type or POST /scan/device, which never answer DEVICE_TYPE_CHANGED.',
});

/**
 * `DEVICE_TYPE_CHANGED` is a header mismatch or a queued act across a switch: never retried. An act in flight
 * across a switch answers `SCAN_CONFIG_CHANGED` first (the claim's epoch check); the replay then answers
 * `DEVICE_TYPE_CHANGED`, so a client handles that code from the config refresh inside its replay.
 */
export const DEVICE_TYPE_ERROR_STATUS = {
  DEVICE_TYPE_CHANGED: 409,
  DEVICE_TYPE_UNSUPPORTED: 422,
  KIOSK_SETTINGS_REQUIRED: 422,
  KIOSK_SETTINGS_INVALID: 422,
} as const;
