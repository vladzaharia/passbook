import type { ReactNode } from 'react';
import type { CustomerSub } from '../../../shared/copy/scan-customer.ts';
import type { ScreenTone } from '../result/screen-look.ts';

/** The presets a Marquee screen can draw. P1 is the Validator, the original layout. */
export type PresetId = 'validator' | 'greeting' | 'line' | 'strip';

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
  preset?: PresetId | undefined;
}
