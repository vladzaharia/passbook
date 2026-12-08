import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { ScannerSettingsSchema } from './scan.ts';
import { ScanCameraSettingSchema } from './scan-base.ts';
import { ScanJoinCodeValueSchema } from './scan-device.ts';
import { ScanDeviceOverridesWriteSchema } from './scanning-device-overrides-write.ts';
import { ScanningSessionSettingsWriteSchema } from './scanning-sessions.ts';

/**
 * Doors (DIRECTION §6-§7): `auto` on writes, join codes, device moves and the doors an event opens.
 * Additive: every read shape stays as it is, and these write shapes take effect only when a route
 * adopts them (P1-c onwards), because a stored `auto` needs the resolver to read it.
 */

/** "Derive here": a write value only. Reads that natives parse never carry it. */
export const AUTO = 'auto' as const;
const Auto = z.literal(AUTO);

/** Capability inputs turn off only: a stored value may remove what the hardware has, never add. */
const OffOrAuto = z.enum(['off', AUTO]);

/** The fields the derive table covers at a door and on a device. Absent: inherit. */
const autoDeviceShape = {
  camera: z.union([ScanCameraSettingSchema, Auto]).optional(),
  reader: z.union([ScannerSettingsSchema.shape.reader, Auto]).optional(),
  nfc: OffOrAuto.optional(),
  typed: OffOrAuto.optional(),
  /** Find by name. */
  lookup: z.union([z.boolean(), Auto]).optional(),
  showPhoto: z.union([z.boolean(), Auto]).optional(),
};
/** D13: a door may force sign-in on or derive it; only the org may turn it off. */
export const DOOR_SIGN_IN_ORG_ONLY = 'Only the org can turn staff sign-in off.';

/** Door-only: sign-in, Greenlight and Call manager. An org may force `staffSignIn` on. */
export const autoDoorShape = {
  ...autoDeviceShape,
  staffSignIn: z.union([z.literal(true), Auto], { error: DOOR_SIGN_IN_ORG_ONLY }).optional(),
  greenlight: z.union([z.boolean(), Auto]).optional(),
  help: z.union([z.boolean(), Auto]).optional(),
};

/** A door's sparse settings write with `auto`. Arrangement and the Marquee and Lobby presets already take it. */
export const ScanningSessionSettingsAutoWriteSchema = ScanningSessionSettingsWriteSchema.partial()
  .extend(autoDoorShape)
  .strict();
export type ScanningSessionSettingsAutoWrite = z.infer<
  typeof ScanningSessionSettingsAutoWriteSchema
>;

/** A device's overrides write with `auto`; same strictness as `ScanDeviceOverridesWriteSchema`. */
export const ScanDeviceOverridesAutoWriteSchema =
  ScanDeviceOverridesWriteSchema.extend(autoDeviceShape);
export type ScanDeviceOverridesAutoWrite = z.infer<typeof ScanDeviceOverridesAutoWriteSchema>;

export const ScanJoinFamilySchema = z.enum(['staff', 'guest']);
export type ScanJoinFamily = z.infer<typeof ScanJoinFamilySchema>;

/**
 * `POST /scanning-sessions/{id}/join-codes`. Staff codes propose Scanner or Operator from the
 * report; a guest code gives Customer screen or Kiosk.
 */
export const ScanJoinCodeCreateSchema = z
  .strictObject({
    family: ScanJoinFamilySchema,
    type: z.enum(['customer', 'kiosk']).optional(),
  })
  .refine((body) => body.family === 'guest' || body.type === undefined, {
    message: 'Only a guest code takes a type.',
    path: ['type'],
  });
export type ScanJoinCodeCreate = z.infer<typeof ScanJoinCodeCreateSchema>;

/** Shown once; the server keeps only its hash. Both are null when an `Idempotency-Key` replays the mint. */
export const ScanJoinCodeSchema = z.object({
  id: IdSchema,
  code: ScanJoinCodeValueSchema.nullable(),
  url: z.url().nullable(),
  expiresAt: TimestampSchema,
});
export type ScanJoinCode = z.infer<typeof ScanJoinCodeSchema>;

/** A live code in the list: never the code itself. */
export const ScanJoinCodeListItemSchema = z.object({
  id: IdSchema,
  family: ScanJoinFamilySchema,
  expiresAt: TimestampSchema,
  createdAt: TimestampSchema,
});
export type ScanJoinCodeListItem = z.infer<typeof ScanJoinCodeListItemSchema>;
export const ScanJoinCodeListSchema = z.object({ items: z.array(ScanJoinCodeListItemSchema) });

/** `POST /scanners/{id}/move`: in place, Console only, no re-pair. */
export const ScannerMoveSchema = z.strictObject({ sessionId: IdSchema });
export type ScannerMove = z.infer<typeof ScannerMoveSchema>;

/** `PUT /scan-events/{id}/doors`: the doors the event opens. Empty detaches it from every door. */
export const ScanEventDoorsSchema = z.strictObject({
  sessionIds: z
    .array(IdSchema)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, 'List each door once.'),
});
export type ScanEventDoors = z.infer<typeof ScanEventDoorsSchema>;
