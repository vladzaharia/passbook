import type { ScanOutcome } from '../machine/types.ts';
import type { Tint } from './verdict-ring.tsx';

export type Tone = 'ok' | 'heads_up' | 'refused' | 'system';

/** The colour family of an outcome kind. A read saved offline is a check-in the door has taken. */
export const toneOf = (kind: ScanOutcome['kind']): Tone =>
  kind === 'ok' || kind === 'queued'
    ? 'ok'
    : kind === 'heads_up' || kind === 'refused'
      ? kind
      : 'system';

/** Green, amber and red say the verdict; slate says the system, never the person. */
export const TONE_TINT: Record<Tone, Exclude<Tint, 'none'>> = {
  ok: 'green',
  heads_up: 'amber',
  refused: 'red',
  system: 'slate',
};

/** Held and refused interrupt the reader; ok and system wait their turn (via `ui/live-announcer.tsx`). */
export const liveOf = (tone: Tone): 'assertive' | 'polite' =>
  tone === 'heads_up' || tone === 'refused' ? 'assertive' : 'polite';
