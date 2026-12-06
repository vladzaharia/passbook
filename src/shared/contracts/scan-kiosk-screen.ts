import { z } from 'zod';
import { PlainLineSchema } from './common.ts';
import { PassStyleSchema } from './templates.ts';

/**
 * What a Lobby may know about its door: the forms it takes, the pass types it accepts and how to scan.
 * Same shape as the G13 `ScreenInfo` (marquee/04-g13-contract.md §1.2); replaced by an import of it when
 * that contract lands. No template, version, event, zone or scanner id, no counts, no holder data.
 */
export const KIOSK_SCREEN_WAYS = ['reader', 'nfc', 'camera', 'typed'] as const;
export const KioskScreenWaySchema = z.enum(KIOSK_SCREEN_WAYS);
/** Tiles: Phone wallet, Printed pass, Card or tag, Pass code. */
export const KIOSK_SCREEN_MEDIA = ['wallet', 'print', 'tag', 'code'] as const;
export const KioskScreenMediaSchema = z.enum(KIOSK_SCREEN_MEDIA);
export const KIOSK_ACCEPTED_PASS_CAP = 12;

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
const Sha = z.string().regex(/^[0-9a-f]{64}$/);
const Key = z.string().regex(/^[0-9a-f]{16}$/);

export const KioskAcceptedPassSchema = z.strictObject({
  /** Opaque, per session: hmac(sessionId || templateId) cut to 16 hex. Orders and replaces only. */
  key: Key,
  /** Holder-facing description, else logoText, else the template name. */
  name: PlainLineSchema(40),
  style: PassStyleSchema,
  colors: z.strictObject({ bg: Hex, fg: Hex, label: Hex }),
  /** Art shas stay null until the device art route exists. */
  art: z.strictObject({
    logo: Sha.nullable(),
    strip: Sha.nullable(),
    background: Sha.nullable(),
    icon: Sha.nullable(),
    logoText: PlainLineSchema(40).nullable(),
  }),
});
export type KioskAcceptedPass = z.infer<typeof KioskAcceptedPassSchema>;

export const KioskScreenInfoSchema = z.strictObject({
  /** Hash of the rest; the Lobby redraws its modules only when it changes. */
  rev: Key,
  /** Empty: Accepted here is hidden. */
  media: z.array(KioskScreenMediaSchema).max(4),
  passes: z.array(KioskAcceptedPassSchema).max(KIOSK_ACCEPTED_PASS_CAP),
  /** Accepted types past the cap. */
  more: z.number().int().min(0).max(100),
  /** Empty: How to scan is hidden. Never `typed` on a Lobby. */
  ways: z.array(KioskScreenWaySchema).max(4),
  liveCodeMark: z.boolean(),
});
export type KioskScreenInfo = z.infer<typeof KioskScreenInfoSchema>;
