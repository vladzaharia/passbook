import type { LayerContent } from '../content.ts';
import { Draft } from '../draft.tsx';
import { Extras, ValueLines } from '../extras.tsx';
import { ClockIcon, Glyph } from '../glyphs.tsx';
import { ReadingTicket } from '../reading-ticket.tsx';
import { Seal } from '../seal.tsx';
import { slotWords } from '../words.ts';
import './greeting.css';
import { PartialMark } from './glyph-mark.tsx';
import { CueSlot, ModulesSlot } from './slots.tsx';
import type { PresetDef } from './types.ts';

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

/** The word and glyph lead, the name follows; the Buddy has the layer's bottom edge, not a place in this row. */
function Body({ c }: { c: LayerContent }) {
  const w = slotWords(c);
  const kind = w.slot.kind;
  const seat =
    kind === 'idle' || kind === 'review' ? null : (
      <div aria-hidden="true" className="gt-seat gt-mark">
        {w.slot.glyph ? (
          <PartialMark partial={c.partial && kind === 'in'}>
            <Glyph name={w.slot.glyph} />
          </PartialMark>
        ) : null}
      </div>
    );
  if (kind === 'reading')
    return (
      <div className="bdy" data-kind={kind}>
        <ReadingTicket />
      </div>
    );
  let text: React.ReactNode;
  if (kind === 'idle') text = <h1 className="hl">{w.words}</h1>;
  else if (kind === 'review')
    text = c.draft ? (
      <div className="rv">
        {w.greet ? <p className="gw">{w.greet}</p> : null}
        <Draft draft={c.draft} leaving={c.leaving} />
        {w.line ? <p className="sb">{w.line}</p> : null}
        {c.seal ? <Seal i={3} /> : null}
      </div>
    ) : (
      <>
        <h1 className="hl late">{w.words}</h1>
        {c.seal ? <Seal i={3} /> : null}
      </>
    );
  else
    text = (
      <>
        <div className="gt-vrow">
          <h1 className="hl stg" style={stg(0)}>
            {w.words}
          </h1>
        </div>
        {w.greet ? (
          <p className="gw stg" style={stg(1)}>
            {w.greet}
          </p>
        ) : null}
        {w.line ? (
          <p className="ln stg" style={stg(2)}>
            {kind === 'in' ? <ClockIcon /> : null}
            {w.line}
          </p>
        ) : null}
        {kind === 'in' && c.receipt ? <ValueLines r={c.receipt} from={3} /> : null}
        {kind === 'in' ? <Extras c={c} shown={w.line} from={c.receipt ? 6 : 3} /> : null}
        {kind === 'out' && c.seal ? <Seal i={3} /> : null}
      </>
    );
  return (
    <div className="bdy" data-kind={kind}>
      {seat}
      <div className="tx">{text}</div>
      {kind === 'idle' ? (
        <>
          <ModulesSlot c={c} />
          <CueSlot c={c} />
        </>
      ) : null}
    </div>
  );
}

export const greeting: PresetDef = { cls: 'p3', header: true, modules: true, Body };
