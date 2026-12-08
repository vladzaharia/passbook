import {
  CUSTOMER_COPY,
  CUSTOMER_HOLD_KICKER,
  CUSTOMER_VERDICT_COPY,
} from '../../../../shared/copy/scan-customer.ts';
import { SCREEN, type ScreenTone } from '../../result/screen-look.ts';
import type { MarqueeExtras, Resolved, VGlyph, VSlot, VStyle } from '../presets/types.ts';

export type { Resolved, VSlot };

export const VSTYLES: readonly VStyle[] = ['v1', 'v2', 'v3', 'v5', 'v6', 'v7', 'v8', 'v9'];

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

const SIDE_WORD = { l: 'left', r: 'right' } as const;
const fill = (t: string, k: string, v: string) => t.replace(`{${k}}`, v);
const firstName = (n?: string) => (n ?? '').trim().split(/\s+/)[0] ?? '';

const GLYPHS: Record<VStyle, Record<'in' | 'out' | 'desk' | 'hold', VGlyph | null>> = {
  v1: { in: 'check', out: 'door', desk: 'bell', hold: 'hand' },
  v2: { in: 'cc', out: 'door', desk: 'staff', hold: 'hand' },
  v3: { in: 'go', out: 'door', desk: 'bell', hold: 'hand' },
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
    const word = x.words?.hold ?? w.hold;
    const kicker = word.startsWith(CUSTOMER_HOLD_KICKER) ? undefined : CUSTOMER_HOLD_KICKER;
    return { slot, word, glyph, kicker };
  }
  // V3 routes in the guest's frame. One side decides the arrow, the rail and the words.
  const rail = style === 'v3' && x.routeStyle === 'rail';
  if (kind === 'desk') {
    if (!staffed) {
      return { slot, word: CUSTOMER_COPY.calmDesk, glyph: style === 'v3' ? 'hand' : glyph };
    }
    const side = style === 'v3' ? x.deskRoute : undefined;
    const deskWord = x.words?.desk ?? w.desk;
    if (!side)
      return {
        slot,
        word: x.words?.desk ?? (style === 'v3' ? CUSTOMER_COPY.refusedLine : w.desk),
        glyph,
      };
    if (rail) return { slot, word: CUSTOMER_COPY.refusedLine, glyph, rail: side };
    return { slot, word: fill(deskWord, 'side', SIDE_WORD[side]), glyph: 'go', route: side };
  }
  if (kind === 'out') return { slot, word: x.words?.out ?? w.out, glyph };
  const said = slot === 'value' ? undefined : x.words?.in;
  let word: string = said ?? w.in;
  if (style === 'v5' && !said) {
    const n = firstName(x.person);
    word = n ? fill(CUSTOMER_VERDICT_COPY.v5.in, 'name', n) : CUSTOMER_VERDICT_COPY.v5.inAnon;
  }
  if (style !== 'v3') {
    const sub = style === 'v6' && x.lane ? x.lane : undefined;
    return { slot, word, glyph, sub };
  }
  const route = x.route ?? 'a';
  const sub = x.lane ? x.lane : undefined;
  if (rail) {
    return { slot, word, glyph: 'check', sub, rail: route === 'a' ? undefined : route };
  }
  if (route !== 'a' && !said) word = CUSTOMER_VERDICT_COPY.v3[route === 'l' ? 'left' : 'right'];
  return { slot, word, glyph, route, sub };
}
