import type { LayerContent } from '../content.ts';
import { Draft } from '../draft.tsx';
import { Seal } from '../seal.tsx';
import { slotWords } from '../words.ts';
import { SlotMark } from './glyph-mark.tsx';
import { CueSlot } from './slots.tsx';
import './line.css';
import type { PresetDef } from './types.ts';

/** A lane screen read at 2 to 5 m: one glyph and one word, nothing else. */
function Body({ c }: { c: LayerContent }) {
  const w = slotWords(c);
  const long = w.words.length > 11;
  const word = (cls = '') => <h1 className={`word${long ? ' s1' : ''}${cls}`}>{w.words}</h1>;
  return (
    <div className="lane" data-kind={w.slot.kind}>
      {w.slot.kind === 'review' && c.draft ? (
        <div className="tx rv">
          <Draft draft={c.draft} leaving={c.leaving} />
        </div>
      ) : (
        <>
          <SlotMark w={w} partial={c.partial} />
          {w.slot.kind === 'reading' || w.slot.kind === 'review' ? word(' late') : word()}
        </>
      )}
      {c.seal ? <Seal i={3} inline /> : null}
      {w.slot.kind === 'idle' ? <CueSlot c={c} /> : null}
    </div>
  );
}

export const line: PresetDef = { cls: 'p6', header: true, Body };
