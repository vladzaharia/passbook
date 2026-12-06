import { CustomerBuddy, type CustomerBuddyStatus } from '../../live/customer-buddy.tsx';
import type { ScreenTone } from '../../result/screen-look.ts';
import { Brand, Copy } from '../chrome.tsx';
import type { LayerContent } from '../content.ts';
import { Glyph } from '../glyphs.tsx';
import { ValidatorBody } from '../validator.tsx';
import { slotOf, slotWords } from '../words.ts';
import { DetailRows, IdleBody, PosterPane } from './parts.tsx';
import './desk.css';
import type { PresetDef } from './types.ts';
import { useClock } from './use-clock.ts';

const BUDDY: Record<ScreenTone, CustomerBuddyStatus> = {
  ready: 'ready',
  checking: 'checking',
  review: 'review',
  accepted: 'accepted',
  checkedOut: 'checkedOut',
  rejected: 'needsStaff',
  attention: 'needsStaff',
  undone: 'undone',
  failed: 'needsStaff',
  offline: 'needsStaff',
};

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

/**
 * P8 Desk, for the attendant's side: words on the left, the poster card on the right with nothing
 * over it, the Buddy on the words' bottom line. A verdict puts its glyph and word on top and the
 * details beside the greeting.
 */
function DeskLayout({ c, live }: { c: LayerContent; live: boolean }) {
  const clock = useClock(undefined, c.timeZone);
  const slot = slotOf(c);
  const { words, greet, line } = slotWords(c);
  const hasRows = slot.kind === 'in' && c.rows && c.rows.length > 0;
  const buddy =
    slot.kind === 'reading' ? null : (
      <div className="dk-buddy" aria-hidden="true">
        <CustomerBuddy status={BUDDY[c.tone]} replay={c.replay} />
      </div>
    );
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
                <Glyph name={slot.glyph as NonNullable<typeof slot.glyph>} />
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
                  </div>
                  {buddy}
                </div>
                {hasRows && c.rows ? <DetailRows rows={c.rows} /> : null}
              </div>
            </div>
          ) : (
            <div className="dk-plain" data-kind={slot.kind}>
              {slot.kind === 'idle' ? <IdleBody c={c} buddy={buddy} /> : <ValidatorBody c={c} />}
              {slot.kind === 'idle' ? null : buddy}
            </div>
          )}
        </Copy>
      </div>
      <PosterPane art={c.poster} />
    </>
  );
}

export const desk: PresetDef = { cls: 'p8', header: true, Body: ValidatorBody, Layout: DeskLayout };
