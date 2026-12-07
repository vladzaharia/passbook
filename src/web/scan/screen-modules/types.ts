import type { PassView } from '../../../shared/pass-view/index.ts';

// SCREEN_WAYS, SCREEN_MEDIA and the caps below mirror the G13 contract (`ScreenInfo`).
// They are swapped for the contract import when the modules are wired into a screen.

/** Mirrors `SCREEN_WAYS` in the G13 contract (order = guide RANK). Swap for the contract import when it lands. */
export const SCREEN_WAYS = ['reader', 'nfc', 'camera', 'typed'] as const;
export type ScreenWay = (typeof SCREEN_WAYS)[number];

/** Mirrors `SCREEN_MEDIA` in the G13 contract. */
export const SCREEN_MEDIA = ['wallet', 'print', 'tag', 'code'] as const;
export type ScreenMedia = (typeof SCREEN_MEDIA)[number];

export type ScreenPassStyle =
  | 'generic'
  | 'posterGeneric'
  | 'storeCard'
  | 'coupon'
  | 'eventTicket'
  | 'boardingPass';

/** One accepted template, shaped like `ScreenAcceptedPass` in 04: opaque key, no ids, no holder data. */
export interface AcceptedPass {
  key: string;
  name: string;
  style: ScreenPassStyle;
  colors: { bg: string; fg: string; label: string };
  art?: { logoText: string | null };
  /** Render data for a mini PassCard of the template. Absent: the silhouette stands in. */
  view?: PassView;
}

export type ModuleSize = 'S' | 'M' | 'L';

/** S shows 3 cards, M 4, L 5; the rest fold into the "+N more" stack. */
export const ACCEPTED_CAP: Record<ModuleSize, number> = { S: 3, M: 4, L: 5 };

export type ReaderEdge = 'top' | 'right' | 'bottom' | 'left';

/** Card width per size (px). The full render only shows when the card is at least this tall. */
export const CARD_WIDTH: Record<ModuleSize, number> = { S: 44, M: 56, L: 70 };
export const FULL_RENDER_MIN_HEIGHT = 120;
export const CARD_RATIO = 460 / 320;

/** M3: what the line says. `at` is epoch ms; the time shows in `timeZone`. */
export type HoursKind = 'openUntil' | 'opensAt' | 'goodUntil' | 'doorsAt';
