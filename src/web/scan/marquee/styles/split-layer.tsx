import { CUSTOMER_VERDICT_COPY } from '../../../../shared/copy/scan-customer.ts';
import { SCREEN } from '../../result/screen-look.ts';
import type { LayerContent, LayerHooks } from '../presets/types.ts';
import { ReadingTicket } from '../reading-ticket.tsx';
import { SLOT } from '../slots.ts';
import { VerdictGlyph } from './verdict-glyphs.tsx';

/**
 * V4 Split lanes: two panes edge to edge with one divider and no inner frame. The lit pane takes the
 * wash, the glyph and the word; the other drops back to its lane label.
 */
export function SplitBody({ c, h }: { c: LayerContent; h: LayerHooks }) {
  const v = h.v;
  const lit = v && v.slot !== 'offline' ? v.half : undefined;
  const slot = SLOT[c.tone];
  const words = SCREEN[c.tone].title;
  const W = CUSTOMER_VERDICT_COPY.v4;
  const pane = (side: 'l' | 'r') => {
    const on = lit === side;
    const tone = on ? (side === 'r' ? 'neu' : (h.tone ?? slot.tone)) : side === 'l' ? 'ok' : 'neu';
    return (
      <div className="hf" data-side={side} data-on={on ? '' : undefined} data-tone={tone}>
        {on && v ? (
          <>
            {v.glyph ? (
              <VerdictGlyph name={v.glyph} route={v.route} partial={v.slot === 'partial'} />
            ) : null}
            {v.kicker ? <p className="kk">{v.kicker}</p> : null}
            <h1 className="hl stg word">{v.word}</h1>
          </>
        ) : (
          <>
            <VerdictGlyph
              name={side === 'l' ? 'go' : 'bell'}
              route={side === 'l' ? 'l' : undefined}
            />
            <p className="lab">{side === 'l' ? W.entry : W.deskLane}</p>
            {side === 'l' && slot.kind === 'reading' ? <ReadingTicket small /> : null}
          </>
        )}
      </div>
    );
  };
  return (
    <div className="sp" data-lit={lit}>
      {pane('l')}
      <i className="dv" />
      {pane('r')}
      {!v ? <p className="sr-only">{words}</p> : null}
    </div>
  );
}
