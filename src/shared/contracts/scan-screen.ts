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

/** A hash input lowercases the digits (`canonicalScreenInfo`), so both cases are accepted here. */
const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** A stored image asset, by sha-256. The art route serves only shas listed in the caller's own `ScreenInfo`. */
export const ScreenShaSchema = z.string().regex(/^[0-9a-f]{64}$/);
/** Most posters a screen lists. */
export const SCREEN_POSTER_CAP = 5;
const KeySchema = z.string().regex(/^[0-9a-f]{16}$/);

const acceptedPassShape = {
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
};
export const ScreenAcceptedPassSchema = z.strictObject(acceptedPassShape);
export type ScreenAcceptedPass = z.infer<typeof ScreenAcceptedPassSchema>;

/** An org poster a screen may fetch: sha, stored size, and the cover-crop focus in percent. */
export const ScreenPosterSchema = z.strictObject({
  sha: ScreenShaSchema,
  w: z.number().int().min(1).max(2560),
  h: z.number().int().min(1).max(2560),
  fx: z.number().int().min(0).max(100),
  fy: z.number().int().min(0).max(100),
});
export type ScreenPoster = z.infer<typeof ScreenPosterSchema>;
export const ScreenPosterReadSchema = z.object(ScreenPosterSchema.shape);

const screenInfoShape = {
  /** A hash of the canonical rest (`canonicalScreenInfo`): a screen redraws its modules only when it changes. */
  rev: KeySchema,
  /** Empty: hide the Accepted media tiles. */
  media: z.array(ScreenMediaSchema).max(4),
  passes: z.array(ScreenAcceptedPassSchema).max(ACCEPTED_PASS_CAP),
  /** Templates past the cap (`ADMITS_TEMPLATE_CAP` is 100). */
  more: z.number().int().min(0).max(100),
  /** Empty: hide How to scan. */
  ways: z.array(ScreenWaySchema).max(4),
  /** The org's mask shas the screen may fetch from the art route (verdict icons, 05 §5). */
  marks: z.array(ScreenShaSchema).max(4),
  /**
   * The LiveCode mark may show on the media tile: some accepted template has LiveCode and 'live' is
   * accepted. Not `marks`, which lists verdict icon mask shas. Absent reads as false.
   */
  liveCodeMark: z.boolean().optional(),
  /** The org's poster images for idle (art store). Absent reads as none; at most five. */
  posters: z.array(ScreenPosterSchema).max(SCREEN_POSTER_CAP).optional(),
};
export const ScreenInfoSchema = z.strictObject(screenInfoShape);
export type ScreenInfo = z.infer<typeof ScreenInfoSchema>;

/**
 * What a client parses with: keys from a newer server are dropped, and a body it cannot read at
 * all reads as absent (the screen shows its defaults). The strict forms above are for what a
 * server writes and for the privacy tests.
 */
export const ScreenAcceptedPassReadSchema = z.object(acceptedPassShape);
export const ScreenInfoReadObjectSchema = z.object({
  ...screenInfoShape,
  liveCodeMark: z.boolean().default(false),
  posters: z.array(ScreenPosterReadSchema).max(SCREEN_POSTER_CAP).optional().catch(undefined),
  passes: z.array(ScreenAcceptedPassReadSchema).max(ACCEPTED_PASS_CAP),
});
export const ScreenInfoReadSchema = ScreenInfoReadObjectSchema.optional().catch(undefined).meta({
  // The OpenAPI generator cannot describe `.catch`; `ScreenInfoSchema` documents each field.
  type: 'object',
  description:
    'Same fields as `ScreenInfo`. Unknown keys are dropped; an unreadable body is absent.',
});

/** The part of `ScreenInfo` a kiosk is sent (`KioskConfig.screen`), read the same way. */
export const KioskScreenReadSchema = ScreenInfoReadObjectSchema.pick({
  rev: true,
  media: true,
  passes: true,
  more: true,
  ways: true,
  marks: true,
  liveCodeMark: true,
})
  .optional()
  .catch(undefined)
  .meta({
    type: 'object',
    description: 'The `ScreenInfo` fields a kiosk shows. Unreadable is absent.',
  });

/**
 * The text `rev` is the hash of: every field but `rev`, keys in a fixed order and hex colours in
 * lower case, so one set of templates always gives one `rev`. A server hashes this (sha-256, cut
 * to 16 hex) with its per-session key; a client never recomputes it.
 */
export function canonicalScreenInfo(info: Omit<ScreenInfo, 'rev'>): string {
  return JSON.stringify({
    media: info.media,
    passes: info.passes.map((pass) => ({
      key: pass.key,
      name: pass.name,
      style: pass.style,
      colors: {
        bg: pass.colors.bg.toLowerCase(),
        fg: pass.colors.fg.toLowerCase(),
        label: pass.colors.label.toLowerCase(),
      },
      art: {
        logo: pass.art.logo,
        strip: pass.art.strip,
        background: pass.art.background,
        icon: pass.art.icon,
        logoText: pass.art.logoText,
      },
    })),
    more: info.more,
    ways: info.ways,
    marks: info.marks,
    ...(info.liveCodeMark ? { liveCodeMark: true } : {}),
    ...(info.posters?.length
      ? {
          posters: info.posters.map((poster) => ({
            sha: poster.sha,
            w: poster.w,
            h: poster.h,
            fx: poster.fx,
            fy: poster.fy,
          })),
        }
      : {}),
  });
}
