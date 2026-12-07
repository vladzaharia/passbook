import { z } from 'zod';
import { SCAN_SETUP_PRESET_IDS } from '../scan-setup-preset-ids.ts';
import { MARQUEE_PRESETS, VERDICT_STYLES } from './scan-customer-display.ts';
import { KioskPresetIdSchema } from './scan-kiosk.ts';
import {
  GroupKeySchema,
  type ScreenKind,
  ScreenKindSchema,
  ScreenPresetIdSchema,
} from './scan-settings-base.ts';

/**
 * Preset galleries. A kind has one gallery per thing a preset fills: `look` (setup presets for
 * Scanner and Operator, Marquee for the guest screen, Lobby for the kiosk), the display
 * `arrangement`, and the guest `verdict_style`. Each sheet holds one preset per gallery.
 */
export const SCREEN_GALLERIES = ['look', 'arrangement', 'verdict_style'] as const;
export const ScreenGallerySchema = z.enum(SCREEN_GALLERIES);
export type ScreenGallery = z.infer<typeof ScreenGallerySchema>;

/**
 * Arrangement ids: the live `PRESETS` keys (`scan-arrangements.ts`) and the two S2 adds
 * (`operator-external`, `scanner-external`). Ids never change; natives read them.
 */
export const ARRANGEMENT_IDS = [
  'auto',
  'split',
  'operator-customer',
  'scanner-customer',
  'inside',
  'outside',
  'main-external',
  'operator-external',
  'scanner-external',
] as const;
export type ArrangementId = (typeof ARRANGEMENT_IDS)[number];

/** Verdict styles in the gallery: V4 is cut, the route rides on V3. */
export const VERDICT_STYLE_GALLERY = VERDICT_STYLES.filter((style) => style !== 'v4');

/** Every gallery a kind has, with its ids in tile order. A kiosk has no arrangement: one screen. */
export const GALLERY_IDS: Readonly<
  Record<ScreenKind, Partial<Record<ScreenGallery, readonly string[]>>>
> = {
  scanner: { look: SCAN_SETUP_PRESET_IDS, arrangement: ARRANGEMENT_IDS },
  operator: { look: SCAN_SETUP_PRESET_IDS, arrangement: ARRANGEMENT_IDS },
  customer: {
    look: MARQUEE_PRESETS,
    verdict_style: VERDICT_STYLE_GALLERY,
    arrangement: ARRANGEMENT_IDS,
  },
  kiosk: { look: KioskPresetIdSchema.options, verdict_style: VERDICT_STYLE_GALLERY },
};

/** The ids of a kind's gallery, or undefined when the kind has no such gallery. */
export const galleryIds = (kind: ScreenKind, gallery: ScreenGallery) => GALLERY_IDS[kind][gallery];

/** Galleries whose `auto` entry resolves on the device and reports a screen. */
export const galleryHasAuto = (kind: ScreenKind, gallery: ScreenGallery) =>
  gallery === 'arrangement' || (kind === 'customer' && gallery === 'look');

/** `GET /screen-presets?kind=&gallery=`. */
export const ScreenPresetsQuerySchema = z
  .strictObject({ kind: ScreenKindSchema, gallery: ScreenGallerySchema })
  .refine((q) => galleryIds(q.kind, q.gallery) !== undefined, {
    message: 'This screen has no such gallery.',
    path: ['gallery'],
  });

/** One tile: ids only; names come from copy. */
export const ScreenPresetSchema = z.strictObject({
  id: ScreenPresetIdSchema,
  kind: ScreenKindSchema,
  gallery: ScreenGallerySchema,
  /** Groups the preset fills; Apply lists them as "Replaces: …". `checkPresetReplaces` holds the rules. */
  replaces: z.array(GroupKeySchema).max(20),
  /** Live presets follow later preset changes; stamped ones are copied at apply and diffed. */
  semantics: z.enum(['live', 'stamped']),
});
export type ScreenPreset = z.infer<typeof ScreenPresetSchema>;

/**
 * A gallery as the server sends it: every id of the gallery once, each tile of this kind and
 * gallery. Lobby's ids follow `KioskPresetIdSchema` in order; other galleries may reorder tiles.
 */
export const ScreenPresetListSchema = z
  .strictObject({
    kind: ScreenKindSchema,
    gallery: ScreenGallerySchema,
    items: z.array(ScreenPresetSchema).max(12),
  })
  .superRefine((list, ctx) => {
    const ids = galleryIds(list.kind, list.gallery);
    if (!ids) {
      ctx.addIssue({
        code: 'custom',
        path: ['gallery'],
        message: 'This screen has no such gallery.',
      });
      return;
    }
    list.items.forEach((item, i) => {
      if (item.kind !== list.kind || item.gallery !== list.gallery)
        ctx.addIssue({ code: 'custom', path: ['items', i], message: 'Another gallery’s preset.' });
    });
    const got = list.items.map((item) => item.id);
    const exact = list.kind === 'kiosk' && list.gallery === 'look';
    const same = exact
      ? got.join() === ids.join()
      : got.length === ids.length &&
        new Set(got).size === got.length &&
        got.every((id) => ids.includes(id));
    if (!same)
      ctx.addIssue({
        code: 'custom',
        path: ['items'],
        message: exact ? 'List the kiosk presets in their fixed order.' : 'List each preset once.',
      });
  });
export type ScreenPresetList = z.infer<typeof ScreenPresetListSchema>;
