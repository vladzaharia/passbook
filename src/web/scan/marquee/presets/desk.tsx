import { Brand, Copy } from '../chrome.tsx';
import type { LayerContent } from '../content.ts';
import { Extras, ValueLines } from '../extras.tsx';
import { Glyph } from '../glyphs.tsx';
import { Seal } from '../seal.tsx';
import { ValidatorBody } from '../validator.tsx';
import { slotOf, slotWords } from '../words.ts';
import { PartialMark } from './glyph-mark.tsx';
import { DetailRows, IdleBody, PosterPane } from './parts.tsx';
import './desk.css';
import type { PresetDef } from './types.ts';
import { useClock } from './use-clock.ts';

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

/**
 * P8 Desk, for the attendant's side: words on the left, the poster card on the right with nothing
 * over it, the Buddy on the layer's bottom edge, beside the poster. A verdict puts its glyph and word on top and the
 * details beside the greeting.
 */
function DeskLayout({ c, live }: { c: LayerContent; live: boolean }) {
  const clock = useClock(undefined, c.timeZone);
  const slot = slotOf(c);
  const { words, greet, line } = slotWords(c);
  const hasRows = slot.kind === 'in' && c.rows && c.rows.length > 0;
  const verdict = slot.glyph !== null;
  return (
    <>
      <div className="dk-words">
        <div className="dk-hd">
          <Brand c={c} />
          <span className="clk">{clock}</span>
        </div>
        <Copy live={live} className="dk-copy">
          {verdict ? (
            <div className="bdy dk-vd">
              <div className="dk-vrow">
                <PartialMark partial={c.partial && slot.kind === 'in'}>
                  <Glyph name={slot.glyph as NonNullable<typeof slot.glyph>} />
                </PartialMark>
                <h1 className="hl stg" style={stg(0)}>
                  {words}
                </h1>
              </div>
              <div className={`dk-cols${hasRows ? ' two' : ''}`}>
                <div className="dk-col">
                  <div className="tx">
                    {greet ? (
                      <p className="gw stg" style={stg(1)}>
                        {greet}
                      </p>
                    ) : null}
                    {line ? (
                      <p className="ln stg" style={stg(2)}>
                        {line}
                      </p>
                    ) : null}
                    {slot.kind === 'in' && c.receipt ? <ValueLines r={c.receipt} from={3} /> : null}
                    {slot.kind === 'in' ? (
                      <Extras c={c} shown={line} from={c.receipt ? 6 : 3} />
                    ) : null}
                    {slot.kind === 'out' && c.seal ? <Seal i={3} /> : null}
                  </div>
                </div>
                {hasRows && c.rows ? <DetailRows rows={c.rows} /> : null}
              </div>
            </div>
          ) : (
            <div className="dk-plain" data-kind={slot.kind}>
              {slot.kind === 'idle' ? <IdleBody c={c} /> : <ValidatorBody c={c} />}
            </div>
          )}
        </Copy>
      </div>
      <PosterPane art={c.poster} />
    </>
  );
}

export const desk: PresetDef = {
  cls: 'p8',
  header: true,
  modules: true,
  Body: ValidatorBody,
  Layout: DeskLayout,
};
