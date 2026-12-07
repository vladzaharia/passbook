import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import { ResultSheet } from '../../result/result-sheet.tsx';
import { SCREEN } from '../../result/screen-look.ts';
import { Extras, ValueLines } from '../extras.tsx';
import { ClockIcon, Glyph } from '../glyphs.tsx';
import { ReadingTicket } from '../reading-ticket.tsx';
import { Seal } from '../seal.tsx';
import { SLOT } from '../slots.ts';
import { verdictGreet, verdictLine } from '../styles/verdict-body.tsx';
import { VerdictGlyph } from '../styles/verdict-glyphs.tsx';
import './frame.css';
import type { LayerContent, LayerHooks } from './types.ts';

/** The poster stand-in until G6 posters land: the brand's colour, name and two shapes. */
function Poster({ name }: { name: string }) {
  return (
    <div className="base" aria-hidden="true">
      <div className="poster">
        <i className="pa" />
        <i className="pb" />
        <b>{name}</b>
      </div>
    </div>
  );
}

function SheetMark({ c, h }: { c: LayerContent; h: LayerHooks }) {
  const v = h.v;
  const slot = SLOT[c.tone];
  if (v?.glyph)
    return <VerdictGlyph name={v.glyph} route={v.route} partial={v.slot === 'partial'} />;
  if (slot.glyph) return <Glyph name={slot.glyph} />;
  return <div className="ld sm" aria-hidden="true" />;
}

/** The pass-fan mark: three tilted cards, the board's stand-in for the holder's passes. */
function PassFan() {
  return (
    <span className="fan" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/** Idle: the poster alone, with a small welcome chip and the reader cue at its bottom-left. */
function FrameChip({ c }: { c: LayerContent }) {
  return (
    <>
      <Poster name={c.brandName} />
      <div className="fp-chip">
        <PassFan />
        <div className="fp-ct">
          <h1 className="fp-wel">{CUSTOMER_COPY.welcomeTo.replace('{name}', c.brandName)}</h1>
          {c.cue}
        </div>
      </div>
    </>
  );
}

/**
 * P5 Frame. The poster fills the display; every state is the scanner's ResultSheet at its compact
 * detent, floating centred above a bottom inset. The grabber is hidden here: a Screen never takes input.
 */
export function FrameBody({ c, h }: { c: LayerContent; h: LayerHooks }) {
  const v = h.v;
  const r = c.receipt;
  const kind = SLOT[c.tone].kind;
  const idle = kind === 'idle';
  const word = idle
    ? ''
    : kind === 'offline'
      ? SCREEN[c.tone].hint || CUSTOMER_COPY.reconnecting
      : (v?.word ?? c.draft?.label ?? SCREEN[c.tone].title);
  const showValue = v?.slot === 'value' && !!r;
  const greet = v && !showValue ? verdictGreet(c, h) : '';
  const line = showValue ? '' : c.draft ? c.draft.value : v ? verdictLine(c, h) : '';
  const tone = SLOT[c.tone].tone;
  if (idle) return <FrameChip c={c} />;
  return (
    <>
      <Poster name={c.brandName} />
      <div className="fsh">
        <ResultSheet resetKey={c.replay}>
          <div className="scan-result fp-card" data-kind={tone || 'idle'}>
            <div className="fp-row">
              {kind === 'reading' ? <ReadingTicket small /> : <SheetMark c={c} h={h} />}
              <div className="tx">
                {v?.kicker ? <p className="kk">{v.kicker}</p> : null}
                <h1 className="vw word">{word}</h1>
                {greet ? <p className="gw">{greet}</p> : null}
                {line ? (
                  <p className="gw ln">
                    {v?.slot === 'in' ? <ClockIcon /> : null}
                    {line}
                  </p>
                ) : null}
                {showValue && r ? <ValueLines r={r} from={3} /> : null}
                {v?.slot === 'in' ? (
                  <Extras c={c} shown={[greet, line]} />
                ) : c.seal ? (
                  <Seal i={3} />
                ) : null}
              </div>
            </div>
          </div>
        </ResultSheet>
      </div>
    </>
  );
}
