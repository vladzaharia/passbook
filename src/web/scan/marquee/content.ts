import type { ReactNode } from 'react';
import type { CustomerSub } from '../../../shared/copy/scan-customer.ts';
import type { ScreenTone } from '../result/screen-look.ts';
import type { ReaderEdge } from './idle.ts';

/** The presets a Marquee screen can draw. P1 is the Validator, the original layout. */
export type PresetId = 'validator' | 'greeting' | 'line' | 'strip' | 'split' | 'desk';

/** What one layer says. The old layer keeps its own copy of these while it leaves. */
export interface LayerContent {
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
  /** Draw the Already-in card instead of the tone's own. */
  hold?: boolean | undefined;
  eyebrow?: string | undefined;
  note?: string | undefined;
  sub?: CustomerSub | undefined;
  /** Staff paused the screen: "Back soon", no data, no cue. */
  paused?: boolean | undefined;
  /** The edge that faces the reader. Top until the contract carries it. */
  edge?: ReaderEdge | undefined;
  /** The device reports NFC: the cue adds Tap. */
  nfc?: boolean | undefined;
  preset?: PresetId | undefined;
  /** The details beside the verdict (Split, Desk): label and value pairs. */
  rows?: readonly { label: string; value: string }[] | undefined;
  /** Art for the poster pane (Split, Desk); the fixture art stands in until posters ship. */
  poster?: ReactNode | undefined;
  /** The org's time zone, for the Desk clock; the default zone when absent. */
  timeZone?: string | null | undefined;
}
