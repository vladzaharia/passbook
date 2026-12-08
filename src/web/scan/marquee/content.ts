import type { ReactNode } from 'react';
import type { CustomerSub } from '../../../shared/copy/scan-customer.ts';
import type { ScreenTone } from '../result/screen-look.ts';
import type { ReaderEdge } from './idle.ts';

/** The presets a Marquee screen can draw. P1 is the Validator, the original layout. */
export type PresetId =
  | 'validator'
  | 'greeting'
  | 'line'
  | 'strip'
  | 'split'
  | 'desk'
  | 'receipt'
  | 'frame';
export type VStyle = 'v1' | 'v2' | 'v3' | 'v5' | 'v6' | 'v7' | 'v8' | 'v9';
export type Route = 'l' | 'r' | 'a';

/** What a preset and a verdict style add to a layer. Until the contract lands a fixture or `?preset=` picks them. */
export interface MarqueeExtras {
  /** An attention verdict that is a hold, not a desk call. No time, name or reason ever shows. */
  hold?: boolean | undefined;
  vstyle?: VStyle | undefined;
  /** The holder's first name, V5 only. */
  person?: string | undefined;
  /**
   * A paid or added amount, for Receipt. The strings are linted by the C1a contract's verdict-words
   * (PR #1312) when the screen is wired to it.
   */
  receipt?: { label: string; value: string; note?: string | undefined } | undefined;
  /** An accepted entry that is only partly paid: amber with a dot. */
  partial?: boolean | undefined;
  /** Words the org or the session set per slot; an absent slot keeps the style's own copy. */
  words?: Partial<Record<'in' | 'out' | 'hold' | 'desk', string>> | undefined;
  /** Which way the lane runs, V3. */
  route?: Route | undefined;
  /** Which side the desk is on, V3. */
  deskRoute?: 'l' | 'r' | undefined;
  /** How V3 shows a route: one arrow in the glyph seat (default) or a lit rail on the route's edge. */
  routeStyle?: 'arrow' | 'rail' | undefined;
  /** The lane name, shown as a sub on V3 and V6; linted by the C1a verdict-words (PR #1312) at wiring. */
  lane?: string | undefined;
  /** False outside staffed hours: no desk route, and the desk says "One moment please". Default true. */
  staffed?: boolean | undefined;
  /** Validity as plain text ("Good until 1:07 PM"), on an accepted entry; already in the org zone. */
  until?: string | undefined;
  /** Stamps toward a reward, on an accepted entry. */
  progress?: { n: number; goal: number } | undefined;
  /** The entry was verified by LiveCode and the screen shows the mark: the seal on an accepted verdict. */
  seal?: boolean | undefined;
  /** The how-to list is on screen, so the reader cue keeps only its arrow. */
  howto?: boolean | undefined;
}

/** What one layer says. The old layer keeps its own copy of these while it leaves. */
export interface LayerContent extends MarqueeExtras {
  tone: ScreenTone;
  replay: number;
  brandName: string;
  logoUrl: string | null;
  title?: string | undefined;
  draft?: { label: string; value: string } | undefined;
  leaving?: boolean | undefined;
  /** The idle reader cue (MQ5), drawn in the preset's cue slot. */
  cue?: ReactNode;
  /** The idle info modules (MQ7), drawn in the preset's modules slot. */
  modules?: ReactNode;
  eyebrow?: string | undefined;
  note?: string | undefined;
  sub?: CustomerSub | undefined;
  /** The idle screen settled to attract (no scan for the dwell): the Buddy sleeps. Idle only. */
  asleep?: boolean | undefined;
  /** Staff paused the screen: "Back soon", no data, no cue. */
  paused?: boolean | undefined;
  /** The edge that faces the reader. Top until the contract carries it. */
  edge?: ReaderEdge | undefined;
  /** The device reports NFC: the cue adds Tap. */
  nfc?: boolean | undefined;
  preset?: PresetId | undefined;
  /** The org's brand colour as hex, for the state clash check; absent when the org has none. */
  brand?: string | undefined;
  /** The details beside the verdict (Split, Desk): label and value pairs. */
  rows?: readonly { label: string; value: string }[] | undefined;
  /** Art for the poster pane (Split, Desk); the fixture art stands in until posters ship. */
  poster?: ReactNode | undefined;
  /** The org's time zone, for the Desk clock; the default zone when absent. */
  timeZone?: string | null | undefined;
  /** The `buddy` display setting: absent means the look's default (off on Line and Strip). */
  buddy?: boolean | undefined;
  /** A white-label screen: no Buddy, and no lane reserved for one. */
  whiteLabel?: boolean | undefined;
  /** Duo: Buddy shows on the outside (Customer) screen only. */
  duo?: 'inside' | 'outside' | undefined;
}
