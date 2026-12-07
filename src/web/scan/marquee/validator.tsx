import type { LayerContent } from './content.ts';
import { Draft } from './draft.tsx';
import { Extras, ValueLines } from './extras.tsx';
import { ClockIcon, Glyph } from './glyphs.tsx';
import { IdleBuddy } from './idle.tsx';
import { PartialMark } from './presets/glyph-mark.tsx';
import { CueSlot } from './presets/slots.tsx';
import { ReadingTicket } from './reading-ticket.tsx';
import { Seal } from './seal.tsx';
import { slotWords } from './words.ts';

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

/** P1 Validator, the layer's own body for every slot. */
export function ValidatorBody({ c }: { c: LayerContent }) {
  const { slot, words, greet, line } = slotWords(c);
  switch (slot.kind) {
    case 'idle':
      return (
        <>
          <div className="bdy">
            <div className="tx">
              <h1 className="hl">{words}</h1>
            </div>
            <div aria-hidden="true" className="cstage-buddy">
              <IdleBuddy c={c} className="cstage-buddy-art" />
            </div>
          </div>
          <CueSlot c={c} />
        </>
      );
    case 'reading':
      return (
        <div className="bdy">
          <ReadingTicket />
        </div>
      );
    case 'review':
      return (
        <div className="bdy">
          {c.draft ? (
            <div className="rv">
              {greet ? <p className="gw">{greet}</p> : null}
              <Draft draft={c.draft} leaving={c.leaving} />
              {line ? <p className="sb">{line}</p> : null}
              {c.seal ? <Seal i={3} /> : null}
            </div>
          ) : (
            <>
              <div className="ld" aria-hidden="true" />
              <p className="eb late">{words}</p>
              {c.seal ? <Seal i={3} /> : null}
            </>
          )}
        </div>
      );
    default:
      return (
        <div className="bdy">
          {slot.glyph ? (
            <PartialMark partial={c.partial && slot.kind === 'in'}>
              <Glyph name={slot.glyph} />
            </PartialMark>
          ) : null}
          <div className="tx">
            <h1 className="hl stg" style={stg(0)}>
              {words}
            </h1>
            {greet ? (
              <p className="gw stg" style={stg(1)}>
                {greet}
              </p>
            ) : null}
            {line ? (
              <p className="ln stg" style={stg(2)}>
                {slot.kind === 'in' ? <ClockIcon /> : null}
                {line}
              </p>
            ) : null}
            {slot.kind === 'in' && c.receipt ? <ValueLines r={c.receipt} from={3} /> : null}
            {slot.kind === 'in' ? <Extras c={c} shown={line} from={c.receipt ? 6 : 3} /> : null}
            {slot.kind === 'out' && c.seal ? <Seal i={3} /> : null}
          </div>
        </div>
      );
  }
}
