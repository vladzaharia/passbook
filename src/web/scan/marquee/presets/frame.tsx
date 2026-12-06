import { ResultSheet } from '../../result/result-sheet.tsx';
import { SCREEN } from '../../result/screen-look.ts';
import { Glyph } from '../glyphs.tsx';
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

/**
 * P5 Frame. The poster fills the display; every state is the scanner's ResultSheet at its compact
 * detent, docked at the bottom. The grabber is hidden here: a Screen never takes input.
 */
export function FrameBody({ c, h }: { c: LayerContent; h: LayerHooks }) {
  const v = h.v;
  const r = c.receipt;
  const word =
    v?.slot === 'value' && r ? r.label : (v?.word ?? c.draft?.label ?? SCREEN[c.tone].title);
  const sub =
    v?.slot === 'value' && r
      ? r.value
      : c.draft
        ? c.draft.value
        : v
          ? verdictGreet(c, h) || verdictLine(c, h)
          : '';
  const kind = SLOT[c.tone].tone;
  return (
    <>
      <Poster name={c.brandName} />
      <div className="fsh">
        <ResultSheet resetKey={c.replay}>
          <div className="scan-result fp-card" data-kind={kind || 'idle'}>
            <div className="fp-row">
              <SheetMark c={c} h={h} />
              <div className="tx">
                <h1 className="vw word">{word}</h1>
                {sub ? <p className="gw">{sub}</p> : null}
              </div>
            </div>
          </div>
        </ResultSheet>
      </div>
    </>
  );
}
