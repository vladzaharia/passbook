import type { LayerContent } from '../content.ts';
import { Draft } from '../draft.tsx';
import { Seal } from '../seal.tsx';
import { slotWords } from '../words.ts';
import { SlotMark } from './glyph-mark.tsx';
import { CueSlot } from './slots.tsx';
import './strip.css';
import type { PresetDef } from './types.ts';

/** One row, no header: the glyph, the word, and an amount at the end while one is under review. */
function Body({ c }: { c: LayerContent }) {
  const w = slotWords(c);
  const kind = w.slot.kind;
  const late = kind === 'reading' || (kind === 'review' && !c.draft);
  return (
    <div className="st" data-kind={kind}>
      {kind === 'review' && c.draft ? (
        <Draft draft={c.draft} leaving={c.leaving} />
      ) : (
        <>
          <SlotMark w={w} partial={c.partial} />
          <div className="tx">
            <h1 className={`hl${late ? ' late' : ''}`}>{w.words}</h1>
          </div>
        </>
      )}
      {c.seal ? <Seal i={3} inline /> : null}
      {kind === 'idle' ? <CueSlot c={c} /> : null}
    </div>
  );
}

export const strip: PresetDef = { cls: 'p7', header: false, Body };
