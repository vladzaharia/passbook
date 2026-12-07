import { Extras } from '../extras.tsx';
import { VerdictBody } from '../styles/verdict-body.tsx';
import { VerdictGlyph } from '../styles/verdict-glyphs.tsx';
import { ValidatorBody } from '../validator.tsx';
import { slotOf } from '../words.ts';
import type { LayerContent, LayerHooks } from './types.ts';

/**
 * P4 Receipt. A paid or added amount is the whole screen: the label with its mark, the figure, the
 * balance. Any other verdict keeps the shared styled body at the larger portrait scale.
 */
export function ReceiptBody({ c, h }: { c: LayerContent; h: LayerHooks }) {
  const r = c.receipt;
  const kind = slotOf(c).kind;
  if (kind === 'idle' || kind === 'review') return <ValidatorBody c={c} />;
  if (h.v?.slot !== 'value' || !r) {
    return h.v ? (
      <div className="rc-wrap">
        <VerdictBody c={c} h={h} />
      </div>
    ) : null;
  }
  return (
    <div className="bdy rc">
      <div className="tx">
        <div className="lr stg" style={{ '--i': 0 } as React.CSSProperties}>
          <span className="sm">
            <VerdictGlyph name="check" />
          </span>
          {r.label}
        </div>
        <p className="fg stg" style={{ '--i': 1 } as React.CSSProperties}>
          {r.value}
        </p>
        {r.note ? (
          <p className="ln stg" style={{ '--i': 2 } as React.CSSProperties}>
            {r.note}
          </p>
        ) : null}
        <Extras c={c} shown={r.note} />
      </div>
    </div>
  );
}
