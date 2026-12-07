import { CUSTOMER_COPY, CUSTOMER_REASON_SUB } from '../../../shared/copy/scan-customer.ts';
import { SCREEN, SCREEN_ANONYMOUS } from '../result/screen-look.ts';
import type { LayerContent } from './content.ts';
import { HOLD, SLOT, type Slot } from './slots.ts';

export interface SlotWords {
  slot: Slot;
  words: string;
  /** The greeting line; empty on a public card. */
  greet: string;
  /** The one line under it; on a public card only an allowed customer sub or the fixed hint. */
  line: string;
}

export const slotOf = (c: LayerContent): Slot => (c.hold ? HOLD : SLOT[c.tone]);

/** What a layer says, once, for every preset. Held and refused cards never carry the person or the reason. */
export function slotWords(c: LayerContent): SlotWords {
  const look = SCREEN[c.tone];
  const anonymous = SCREEN_ANONYMOUS.includes(c.tone);
  const allowed =
    c.sub && (Object.values(CUSTOMER_REASON_SUB) as unknown[]).includes(c.sub) ? c.sub : '';
  if (c.hold) return { slot: HOLD, words: CUSTOMER_COPY.holdHeadline, greet: '', line: '' };
  if (c.tone === 'offline')
    return { slot: SLOT.offline, words: CUSTOMER_COPY.reconnecting, greet: '', line: '' };
  return {
    slot: SLOT[c.tone],
    words:
      c.tone === 'failed'
        ? CUSTOMER_COPY.refusedLine
        : (anonymous ? undefined : c.title) || look.title,
    greet: anonymous ? '' : (c.eyebrow ?? ''),
    line: anonymous ? allowed || look.hint : c.note || look.hint,
  };
}
