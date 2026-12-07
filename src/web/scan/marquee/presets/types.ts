import type { ReactNode } from 'react';
import type { LayerContent, Route, VStyle } from '../content.ts';
import type { SlotBg } from '../slots.ts';

export type { MarqueeExtras, Route, VStyle } from '../content.ts';

/** One preset: a layer class, whether it carries the brand header, and the body it draws for every slot. */
export interface PresetDef {
  cls: string;
  header: boolean;
  /** The preset draws the modules slot beside the reader cue. */
  modules?: boolean;
  Body: (props: { c: LayerContent }) => ReactNode;
  /** A preset that lays out the whole layer, brand and copy included (Split, Desk), instead of one body. */
  Layout?: (props: { c: LayerContent; live: boolean }) => ReactNode;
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
  /** V3 rail: the edge that is lit, in the guest's frame; none with one lane or an empty desk. */
  rail?: 'l' | 'r' | undefined;
}

/** The one thing a verdict style, Receipt or Frame changes on a layer; null where the Validator body stands. */
export interface LayerHooks {
  cls: string;
  style: VStyle;
  v: Resolved | null;
  tone?: 'ok' | 'neu' | 'off' | 'warn' | undefined;
  bg?: SlotBg | undefined;
  frame?: boolean | undefined;
  Body?: ((p: { c: LayerContent; h: LayerHooks }) => ReactNode) | undefined;
}

export type { LayerContent };
