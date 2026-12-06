import type { ScreenTone } from '../result/screen-look.ts';

/** What a door shows. in/out/desk/undone are verdicts; idle, reading and review are not. value, partial and hold are reserved for MQ10 and render as a verdict body. */
export type SlotKind =
  | 'idle'
  | 'reading'
  | 'review'
  | 'value'
  | 'partial'
  | 'hold'
  | 'in'
  | 'out'
  | 'desk'
  | 'undone'
  | 'offline';
export type WashTone = 'ok' | 'neu' | 'off' | '';
export type SlotBg = 'brand' | 'wash' | 'sheet' | 'offline';
export type GlyphName = 'check' | 'door' | 'bell' | 'undo' | 'dots';

export interface Slot {
  kind: SlotKind;
  tone: WashTone;
  bg: SlotBg;
  /** The full-display frame; the safe inset is padding, so words never move when it comes or goes. */
  frame: boolean;
  glyph: GlyphName | null;
}

/** One entry per ScreenTone, painted from the CF0 `--w-*` state tokens through `data-tone`. */
export const SLOT: Record<ScreenTone, Slot> = {
  ready: { kind: 'idle', tone: '', bg: 'brand', frame: false, glyph: null },
  checking: { kind: 'reading', tone: '', bg: 'brand', frame: false, glyph: null },
  review: { kind: 'review', tone: '', bg: 'brand', frame: false, glyph: null },
  accepted: { kind: 'in', tone: 'ok', bg: 'wash', frame: true, glyph: 'check' },
  checkedOut: { kind: 'out', tone: 'neu', bg: 'wash', frame: true, glyph: 'door' },
  rejected: { kind: 'desk', tone: 'neu', bg: 'sheet', frame: true, glyph: 'bell' },
  attention: { kind: 'desk', tone: 'neu', bg: 'sheet', frame: true, glyph: 'bell' },
  undone: { kind: 'undone', tone: 'neu', bg: 'sheet', frame: false, glyph: 'undo' },
  // A system failure reads as see-desk to the guest: never an error message on a public screen.
  failed: { kind: 'desk', tone: 'neu', bg: 'sheet', frame: true, glyph: 'bell' },
  offline: { kind: 'offline', tone: 'off', bg: 'offline', frame: false, glyph: 'dots' },
};

/** Already in: a calm card on a verdict, never framed. Reached with `hold`, until MQ10 gives it a tone. */
export const HOLD: Slot = { kind: 'hold', tone: 'neu', bg: 'sheet', frame: false, glyph: 'bell' };

const VERDICT = new Set<SlotKind>(['in', 'out', 'desk', 'undone']);
export const isVerdict = (tone: ScreenTone): boolean => VERDICT.has(SLOT[tone].kind);

export type TransitionKind =
  | 'none'
  | 'cut'
  | 'soft'
  | 'enter'
  | 'swap'
  | 'tone'
  | 'leave'
  | 'drop'
  | 'calm';

/** How the next state replaces the last: the verdict paints at frame 0, the frame and wash move around it. */
export function transitionKind(from: ScreenTone | null, to: ScreenTone): TransitionKind {
  if (!from) return 'none';
  const a = SLOT[from];
  const b = SLOT[to];
  if (a.kind === 'offline' || b.kind === 'offline') return 'calm';
  const va = VERDICT.has(a.kind);
  const vb = VERDICT.has(b.kind);
  if (!va && vb) return 'enter';
  if (va && vb) return a.tone === b.tone ? 'swap' : 'tone';
  if (va && b.kind === 'idle') return 'leave';
  if (va) return 'drop';
  if (a.kind === 'reading' && b.kind === 'idle') return 'soft';
  return 'cut';
}

/** Milliseconds the old layer stays under the new one; 0 removes it at once. Reduced motion is always 0. */
export const DROP_MS: Record<TransitionKind, number> = {
  none: 0,
  cut: 0,
  soft: 0,
  enter: 0,
  swap: 0,
  tone: 220,
  leave: 600,
  drop: 200,
  calm: 480,
};

/** The new layer goes under the old one for these kinds, so the old words fade over it. */
export const UNDER = new Set<TransitionKind>(['leave', 'drop', 'calm']);
