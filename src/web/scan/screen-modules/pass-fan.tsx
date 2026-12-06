import type { CSSProperties } from 'react';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { PassCard } from '../../pass-card/index.tsx';
import { Silhouette } from './silhouette.tsx';
import { type AcceptedPass, CARD_RATIO, FULL_RENDER_MIN_HEIGHT } from './types.ts';

const MORE_WORD = CUSTOMER_COPY.acceptedMore.replace('{n}', '').replace('+', '').trim();

/** Mini PassCards fanned, one lifting at a time; the rest as a "+N" stacked card. */
export function PassFan({
  shown,
  passes,
  rest,
  cardWidth,
}: {
  shown: AcceptedPass[];
  passes: AcceptedPass[];
  rest: number;
  cardWidth: number;
}) {
  const full = cardWidth * CARD_RATIO >= FULL_RENDER_MIN_HEIGHT;
  const slots = shown.length + (rest > 0 ? 1 : 0);
  const style = { '--n': slots, '--m': (slots - 1) / 2, '--cw': `${cardWidth}px` } as CSSProperties;
  return (
    <div className="sm-fan" style={style}>
      {shown.map((p, j) => (
        <div
          key={p.key}
          className="sm-pc"
          style={{ '--j': j } as CSSProperties}
          data-fidelity={full && p.view ? 'render' : 'silhouette'}
        >
          {full && p.view ? <PassCard view={p.view} /> : <Silhouette pass={p} />}
        </div>
      ))}
      {rest > 0 ? (
        <div
          className="sm-pc sm-stk"
          style={{ '--j': shown.length } as CSSProperties}
          data-testid="accepted-more"
        >
          {Array.from({ length: Math.min(3, rest) }, (_, k) => {
            const p = passes[shown.length + k];
            return (
              <span
                key={p?.key ?? `edge${k}`}
                className="sm-se"
                style={{ '--k': k, ...(p ? { background: p.colors.bg } : {}) } as CSSProperties}
              />
            );
          })}
          <b>
            <span>+{rest}</span>
            <small>{MORE_WORD}</small>
          </b>
        </div>
      ) : null}
    </div>
  );
}
