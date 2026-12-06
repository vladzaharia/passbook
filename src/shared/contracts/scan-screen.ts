import { z } from 'zod';
import { PlainLineSchema } from './common.ts';
import { PassStyleSchema } from './templates.ts';

/**
 * What a customer or monitor screen may know about its door (Marquee G13, 04 §1.2). Frozen like
 * the rest of n8-p0 (`scanner-plan.md` §4.1). No template, version, event, zone or scanner id,
 * no scan count and nothing about a holder: `ScreenInfo` is the same for every scan, so it
 * cannot correlate anyone.
 */

/** The ways a guest can present a pass. Order is the staff guide's RANK (`hardware/guide.ts`). */
export const SCREEN_WAYS = ['reader', 'nfc', 'camera', 'typed'] as const;
export const ScreenWaySchema = z.enum(SCREEN_WAYS);
export type ScreenWay = z.infer<typeof ScreenWaySchema>;

/** The M1 tiles: Phone wallet, Printed pass, Card or tag, Pass code. */
export const SCREEN_MEDIA = ['wallet', 'print', 'tag', 'code'] as const;
export const ScreenMediaSchema = z.enum(SCREEN_MEDIA);
export type ScreenMedia = z.infer<typeof ScreenMediaSchema>;

export const ACCEPTED_PASS_CAP = 12;

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** A stored image asset, by sha-256. The art route serves only shas listed in the caller's own `ScreenInfo`. */
export const ScreenShaSchema = z.string().regex(/^[0-9a-f]{64}$/);
const KeySchema = z.string().regex(/^[0-9a-f]{16}$/);

export const ScreenAcceptedPassSchema = z.strictObject({
  /** Opaque and per session (hmac of session and template, cut to 16 hex): orders and replaces only, never joins two sessions. */
  key: KeySchema,
  /** The holder-facing `description`, else the logo text, else the template name. */
  name: PlainLineSchema(40),
  style: PassStyleSchema,
  colors: z.strictObject({ bg: HexColorSchema, fg: HexColorSchema, label: HexColorSchema }),
  art: z.strictObject({
    logo: ScreenShaSchema.nullable(),
    strip: ScreenShaSchema.nullable(),
    background: ScreenShaSchema.nullable(),
    icon: ScreenShaSchema.nullable(),
    logoText: PlainLineSchema(40).nullable(),
  }),
});
export type ScreenAcceptedPass = z.infer<typeof ScreenAcceptedPassSchema>;

export const ScreenInfoSchema = z.strictObject({
  /** A hash of the rest: a screen redraws its modules only when it changes. */
  rev: KeySchema,
  /** Empty: hide the Accepted media tiles. */
  media: z.array(ScreenMediaSchema).max(4),
  passes: z.array(ScreenAcceptedPassSchema).max(ACCEPTED_PASS_CAP),
  /** Templates past the cap (`ADMITS_TEMPLATE_CAP` is 100). */
  more: z.number().int().min(0).max(100),
  /** Empty: hide How to scan. */
  ways: z.array(ScreenWaySchema).max(4),
  // C1b (after LC0): `liveCodeMark: z.boolean().optional()`. Some accepted template has LiveCode and
  // 'live' is accepted, so the media tile may show the mark. Added as an optional field, no reshape.
});
export type ScreenInfo = z.infer<typeof ScreenInfoSchema>;
