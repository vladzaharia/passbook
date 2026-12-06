import type { ScreenTone } from '../../result/screen-look.ts';
import { SLOT } from '../slots.ts';
import { resolveVerdict } from '../styles/index.ts';
import { SplitBody } from '../styles/split-layer.tsx';
import { VerdictBody } from '../styles/verdict-body.tsx';
import { FrameBody } from './frame.tsx';
import { ReceiptBody } from './receipt.tsx';
import type { LayerContent, LayerHooks, VStyle } from './types.ts';

const SPLIT_KINDS = new Set(['idle', 'reading', 'in', 'out', 'desk']);

/**
 * The one hook Layer calls. Without a preset or style the MQ1 Validator body stands (the hooks carry
 * nothing); otherwise a style resolves the words and a preset or V4 may replace the body and the frame.
 */
export function layerHooks(c: LayerContent): LayerHooks | null {
  const preset = c.preset ?? 'validator';
  if (preset === 'validator' && !c.vstyle) return null;
  const style: VStyle = c.vstyle ?? 'v1';
  const slot = SLOT[c.tone];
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
  if (style === 'v4' && SPLIT_KINDS.has(slot.kind)) {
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
