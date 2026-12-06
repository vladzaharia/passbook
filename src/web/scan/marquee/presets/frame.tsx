import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import { ResultSheet } from '../../result/result-sheet.tsx';
import { SCREEN } from '../../result/screen-look.ts';
import { ClockIcon, Glyph } from '../glyphs.tsx';
import { SLOT } from '../slots.ts';
import { verdictGreet, verdictLine } from '../styles/verdict-body.tsx';
import { VerdictGlyph } from '../styles/verdict-glyphs.tsx';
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

/**
 * P5 Frame. The poster fills the display; every state is the scanner's ResultSheet at its compact
 * detent, floating centred above a bottom inset. The grabber is hidden here: a Screen never takes input.
 */
export function FrameBody({ c, h }: { c: LayerContent; h: LayerHooks }) {
  const v = h.v;
  const r = c.receipt;
  const kind = SLOT[c.tone].kind;
  const idle = kind === 'idle';
  const word =
    v?.slot === 'value' && r
      ? r.label
      : idle
        ? CUSTOMER_COPY.welcomeTo.replace('{name}', c.brandName)
        : kind === 'offline'
          ? SCREEN[c.tone].hint || CUSTOMER_COPY.reconnecting
          : (v?.word ?? c.draft?.label ?? SCREEN[c.tone].title);
  const greet = v && v.slot !== 'value' ? verdictGreet(c, h) : '';
  const line =
    v?.slot === 'value' && r ? r.value : c.draft ? c.draft.value : v ? verdictLine(c, h) : '';
  const tone = SLOT[c.tone].tone;
  return (
    <>
      <Poster name={c.brandName} />
      <div className="fsh" data-idle={idle ? '' : undefined}>
        <ResultSheet resetKey={c.replay}>
          <div className="scan-result fp-card" data-kind={tone || 'idle'}>
            <div className="fp-row">
              {idle || kind === 'reading' ? <PassFan /> : <SheetMark c={c} h={h} />}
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
              </div>
              {idle ? (
                <p className="fp-hint">
                  <i className="fp-scan" aria-hidden="true" />
                  {CUSTOMER_COPY.holdCode}
                </p>
              ) : null}
            </div>
          </div>
        </ResultSheet>
      </div>
    </>
  );
}
