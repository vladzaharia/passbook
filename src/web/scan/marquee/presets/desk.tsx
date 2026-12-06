import { CustomerBuddy, type CustomerBuddyStatus } from '../../live/customer-buddy.tsx';
import type { ScreenTone } from '../../result/screen-look.ts';
import { Glyph } from '../glyphs.tsx';
import { Body, Brand, Copy, type PresetComponent, wordsOf } from '../layer.tsx';
import { SLOT } from '../slots.ts';
import { DetailRows, PosterPane } from './parts.tsx';
import './desk.css';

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
export const Desk: PresetComponent = ({ c, live }) => {
  const slot = SLOT[c.tone];
  const { words, greet, line } = wordsOf(c);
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
        <Brand c={c} />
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
              {slot.kind === 'idle' ? (
                <div className="bdy">
                  <div className="tx">
                    <h1 className="hl">{words}</h1>
                    {c.note ? <p className="ln">{c.note}</p> : null}
                  </div>
                </div>
              ) : (
                <Body c={c} />
              )}
              {buddy}
            </div>
          )}
        </Copy>
      </div>
      <PosterPane art={c.poster} />
    </>
  );
};
