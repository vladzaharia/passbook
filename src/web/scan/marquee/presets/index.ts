import type { ScreenTone } from '../../result/screen-look.ts';
import type { PresetId, VStyle } from '../content.ts';
import { resolveVerdict } from '../styles/index.ts';
import { SplitBody } from '../styles/split-layer.tsx';
import { VerdictBody } from '../styles/verdict-body.tsx';
import { slotOf } from '../words.ts';
import { desk } from './desk.tsx';
import { FrameBody } from './frame.tsx';
import { greeting } from './greeting.tsx';
import { line } from './line.tsx';
import { ReceiptBody } from './receipt.tsx';
import { split } from './split.tsx';
import { strip } from './strip.tsx';
import type { LayerContent, LayerHooks, PresetDef } from './types.ts';

/** The presets that replace P1's body. `validator`, `receipt` and `frame` have no entry; they go through `layerHooks`. */
export const PRESETS: Partial<Record<PresetId, PresetDef>> = { greeting, line, strip, split, desk };

const SPLIT_KINDS = new Set(['idle', 'reading', 'in', 'out', 'desk', 'hold']);
const HOOKED = new Set<PresetId | undefined>([undefined, 'validator', 'receipt', 'frame']);

/**
 * The hook for Receipt, Frame and the verdict styles. Without a style the Validator body stands (the
 * hooks carry nothing); otherwise a style resolves the words and Receipt, Frame or V4 may replace the
 * body and the frame. Presets with their own entry in `PRESETS` take none.
 */
export function layerHooks(c: LayerContent): LayerHooks | null {
  if (!HOOKED.has(c.preset)) return null;
  const preset = c.preset ?? 'validator';
  // Level-2 slots (a hold, a value or a partial) need the styled body even on the plain Validator.
  if (preset === 'validator' && !c.vstyle && !c.partial && !c.receipt && !c.hold) return null;
  const style: VStyle = c.vstyle ?? 'v1';
  const slot = slotOf(c);
  const v = resolveVerdict(style, c.tone as ScreenTone, c);
  const h: LayerHooks = { cls: `pr-${preset} vs-${style}`, style, v };
  if (v?.slot === 'partial') h.tone = 'warn';
  const bare = v?.slot === 'hold' || v?.slot === 'offline';
  if (bare) h.frame = false;
  if (preset === 'frame') {
    h.cls += ' fp';
    h.Body = FrameBody;
    return h;
  }
  if (style === 'v4' && SPLIT_KINDS.has(slot.kind) && !(v?.slot === 'hold' && !v.half)) {
    h.cls += ' split';
    h.bg = 'brand';
    h.frame = Boolean(v) && slot.frame && !bare;
    h.Body = SplitBody;
    return h;
  }
  if (preset === 'receipt') {
    h.cls += ' rc';
    h.Body = ReceiptBody;
    return h;
  }
  if (v && slot.kind !== 'offline') h.Body = VerdictBody;
  return h;
}
