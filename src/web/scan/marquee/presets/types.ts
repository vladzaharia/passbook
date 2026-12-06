import type { ReactNode } from 'react';
import type { CustomerSub } from '../../../../shared/copy/scan-customer.ts';
import type { ScreenTone } from '../../result/screen-look.ts';
import type { SlotBg } from '../slots.ts';

export type PresetName = 'validator' | 'receipt' | 'frame';
export type VStyle = 'v1' | 'v2' | 'v3' | 'v4' | 'v5' | 'v6' | 'v7' | 'v8' | 'v9';
export type Route = 'l' | 'r' | 'a';

/** What a preset and a verdict style add to a layer. Until the contract lands a fixture or `?preset=` picks them. */
export interface MarqueeExtras {
  preset?: PresetName | undefined;
  vstyle?: VStyle | undefined;
  /** The holder's first name, V5 only. */
  person?: string | undefined;
  /** A paid or added amount, for Receipt. */
  receipt?: { label: string; value: string; note?: string | undefined } | undefined;
  /** An accepted entry that is only partly paid: amber with a dot. */
  partial?: boolean | undefined;
  /** An attention verdict that is a hold, not a desk call. No time, name or reason ever shows. */
  hold?: boolean | undefined;
  /** Which way the lane runs, V3 and V4. */
  route?: Route | undefined;
  /** Which side the desk is on, V3. */
  deskRoute?: 'l' | 'r' | undefined;
  /** The lane name, shown as a sub on V3 and V6. */
  lane?: string | undefined;
  /** False outside staffed hours: no desk route, and the desk says "One moment please". Default true. */
  staffed?: boolean | undefined;
}

export type VSlot = 'in' | 'out' | 'value' | 'partial' | 'hold' | 'desk' | 'offline';
export type VGlyph =
  | 'check'
  | 'cc'
  | 'go'
  | 'wave'
  | 'ticket'
  | 'dopen'
  | 'door'
  | 'bell'
  | 'staff'
  | 'hand'
  | 'undo'
  | 'dots';

export interface Resolved {
  slot: VSlot;
  word: string;
  glyph: VGlyph | null;
  route?: Route | undefined;
  sub?: string | undefined;
  /** The line above a hold word that is not already "One moment". */
  kicker?: string | undefined;
  /** V4: which half is lit. */
  half?: 'l' | 'r' | undefined;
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
  eyebrow?: string | undefined;
  note?: string | undefined;
  sub?: CustomerSub | undefined;
}

/** The one thing a preset or style changes on a layer; null where the MQ1 Validator body stands. */
export interface LayerHooks {
  cls: string;
  style: VStyle;
  v: Resolved | null;
  tone?: 'ok' | 'neu' | 'off' | 'warn' | undefined;
  bg?: SlotBg | undefined;
  frame?: boolean | undefined;
  Body?: ((p: { c: LayerContent; h: LayerHooks }) => ReactNode) | undefined;
}
