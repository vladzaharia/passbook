import {
  CUSTOMER_COPY,
  CUSTOMER_HOLD_KICKER,
  CUSTOMER_VERDICT_COPY,
} from '../../../../shared/copy/scan-customer.ts';
import { SCREEN, type ScreenTone } from '../../result/screen-look.ts';
import type { MarqueeExtras, Resolved, Route, VGlyph, VSlot, VStyle } from '../presets/types.ts';

export type { Resolved, VSlot };

export const VSTYLES: readonly VStyle[] = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9'];

export const VSLOTS: readonly VSlot[] = [
  'in',
  'out',
  'value',
  'partial',
  'hold',
  'desk',
  'offline',
];

/** The seven slots a tone resolves to. Failed and offline are always the honest system words. */
export function slotFor(tone: ScreenTone, x: MarqueeExtras): VSlot | null {
  switch (tone) {
    case 'accepted':
      if (x.hold) return 'hold';
      return x.receipt ? 'value' : x.partial ? 'partial' : 'in';
    case 'checkedOut':
      return 'out';
    case 'rejected':
      return 'desk';
    case 'attention':
      return x.hold ? 'hold' : 'desk';
    case 'failed':
    case 'offline':
      return 'offline';
    default:
      return null;
  }
}

const fill = (t: string, k: string, v: string) => t.replace(`{${k}}`, v);
const firstName = (n?: string) => (n ?? '').trim().split(/\s+/)[0] ?? '';

const GLYPHS: Record<VStyle, Record<'in' | 'out' | 'desk' | 'hold', VGlyph | null>> = {
  v1: { in: 'check', out: 'door', desk: 'bell', hold: 'hand' },
  v2: { in: 'cc', out: 'door', desk: 'staff', hold: 'hand' },
  v3: { in: 'go', out: 'door', desk: 'bell', hold: 'hand' },
  v4: { in: 'go', out: 'door', desk: 'bell', hold: 'hand' },
  v5: { in: 'wave', out: 'door', desk: 'bell', hold: 'hand' },
  v6: { in: 'ticket', out: 'door', desk: 'staff', hold: 'hand' },
  v7: { in: 'dopen', out: 'door', desk: 'staff', hold: 'hand' },
  v8: { in: 'go', out: 'door', desk: 'staff', hold: 'hand' },
  v9: { in: null, out: null, desk: null, hold: null },
};

/** Pure: the words, glyph and route for one style, slot and set of flags. */
export function resolveVerdict(style: VStyle, tone: ScreenTone, x: MarqueeExtras): Resolved | null {
  const slot = slotFor(tone, x);
  if (!slot) return null;
  if (slot === 'offline') {
    return { slot, word: SCREEN[tone].title, glyph: 'dots' };
  }
  const w = CUSTOMER_VERDICT_COPY[style];
  const staffed = x.staffed !== false;
  const kind = slot === 'value' || slot === 'partial' ? 'in' : slot;
  const glyph = GLYPHS[style][kind];
  if (kind === 'hold') {
    const kicker = w.hold.startsWith(CUSTOMER_HOLD_KICKER) ? undefined : CUSTOMER_HOLD_KICKER;
    // A hold is not a desk call: with nobody at the desk, V4 lights neither pane.
    const half = style === 'v4' && x.staffed !== false ? 'r' : undefined;
    return { slot, word: w.hold, glyph, kicker, half };
  }
  if (kind === 'desk') {
    const side = x.deskRoute === 'l' ? 'left' : x.deskRoute === 'r' ? 'right' : '';
    let word: string = w.desk;
    if (!staffed) word = CUSTOMER_COPY.calmDesk;
    else if (style === 'v3') word = side ? fill(w.desk, 'side', side) : CUSTOMER_COPY.refusedLine;
    return { slot, word, glyph, half: style === 'v4' ? 'r' : undefined };
  }
  if (kind === 'out') return { slot, word: w.out, glyph, half: style === 'v4' ? 'l' : undefined };
  let word: string = w.in;
  let route: Route | undefined;
  if (style === 'v3' || style === 'v4') {
    route = x.route ?? (style === 'v4' ? 'l' : 'a');
    if (style === 'v4') route = route === 'r' ? 'r' : 'l';
    if (route !== 'a') word = CUSTOMER_VERDICT_COPY[style][route === 'l' ? 'left' : 'right'];
  }
  if (style === 'v5') {
    const n = firstName(x.person);
    word = n ? fill(CUSTOMER_VERDICT_COPY.v5.in, 'name', n) : CUSTOMER_VERDICT_COPY.v5.inAnon;
  }
  const sub = (style === 'v3' || style === 'v6') && x.lane ? x.lane : undefined;
  return { slot, word, glyph, route, sub, half: style === 'v4' ? 'l' : undefined };
}
