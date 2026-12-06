// Where each wallet draws the LiveCode mark, and in what ink: one source for the compositor, the
// worker's Google hero and the web previews, so a preview cannot drift from the output.
import { LC_WORD_BOX } from '../../generated/live-code-mark.ts';
import { luma, type Rgb, WHITE } from './color.ts';
import { LIVE_CODE_SIZE, type PosterBox } from './placement.ts';

/** What lies under the mark: the template's own ground, or a photo. */
export type LiveCodeGround = 'light' | 'dark' | 'photo';

/**
 * The mark's one ink. Light grounds take the pass's foreground; dark and photo grounds take the
 * foreground when it is already light, else white. There is no coloured form on a wallet.
 */
export function liveCodeInk(foreground: Rgb, ground: LiveCodeGround): Rgb {
  if (ground === 'light') return foreground;
  return ground === 'dark' && luma(foreground) >= 0.6 ? foreground : WHITE;
}

/** The legacy thumbnail's size and the badge on it, in points from its bottom-right corner. */
export const LIVE_CODE_THUMBNAIL = { w: 90, h: 90 } as const;
export const LIVE_CODE_BADGE = {
  plate: 18,
  inset: 4,
  radius: 5,
  mark: 14,
  fill: '#0B1426',
} as const;

/** The plate and Tick boxes in thumbnail points, top-left origin. */
export function liveCodeBadgeBoxes(thumb: { w: number; h: number } = LIVE_CODE_THUMBNAIL) {
  const b = LIVE_CODE_BADGE;
  const x = thumb.w - b.inset - b.plate;
  const y = thumb.h - b.inset - b.plate;
  const pad = (b.plate - b.mark) / 2;
  return {
    plate: { x, y, w: b.plate, h: b.plate } satisfies PosterBox,
    mark: { x: x + pad, y: y + pad, w: b.mark, h: b.mark } satisfies PosterBox,
  };
}

/** Google's hero renders at the card's width; the lockup sits 16, 12 in from its top-left. */
export const GOOGLE_HERO_LOCKUP = {
  cardW: 358,
  at: { x: 16, y: 12 },
  size: LIVE_CODE_SIZE.default,
} as const;
/** The ink on a light hero: the dark the card uses for text. */
export const GOOGLE_HERO_DARK_INK: Rgb = [28, 28, 30];

/** The lockup's box on a Google hero, in card points. */
export function googleHeroLockupBox(): PosterBox {
  const { at, size } = GOOGLE_HERO_LOCKUP;
  return { x: at.x, y: at.y, w: (LC_WORD_BOX.lockup / 24) * size, h: size };
}

/** The hero lockup's ink from the mean luma under it: light on a dark hero, else the card's dark. */
export function googleHeroInk(meanLuma: number): Rgb {
  return liveCodeInk(GOOGLE_HERO_DARK_INK, meanLuma < 0.5 ? 'dark' : 'light');
}
