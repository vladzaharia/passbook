import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import type { LayerContent } from './content.ts';
import './extras.css';

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

/** The level-2 lines under a verdict: validity as plain text, then the stamps. Nothing when neither is sent. */
export function Extras({ c, from = 3 }: { c: LayerContent; from?: number }) {
  if (!c.until && !c.progress) return null;
  const { progress } = c;
  const text = progress
    ? CUSTOMER_COPY.ofGoal
        .replace('{n}', String(progress.n))
        .replace('{goal}', String(progress.goal))
    : '';
  return (
    <>
      {c.until ? (
        <p className="ln until stg" style={stg(from)}>
          {c.until}
        </p>
      ) : null}
      {progress ? (
        <div className="pg stg" style={stg(from + 1)} role="img" aria-label={text}>
          <span className="pg-dots" aria-hidden="true">
            {Array.from({ length: progress.goal }, (_, i) => `stamp-${i + 1}`).map((id, i) => (
              <i key={id} data-on={i < progress.n ? '' : undefined} />
            ))}
          </span>
          <span className="ln pg-text">{text}</span>
        </div>
      ) : null}
    </>
  );
}
