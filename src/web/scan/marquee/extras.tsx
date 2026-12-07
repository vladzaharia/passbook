import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import type { LayerContent } from './content.ts';
import './extras.css';
import { Seal } from './seal.tsx';

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

const plain = (s: string) => s.trim().toLowerCase();

/** True when the line the screen already shows says the validity (a note of "Good until 10 PM"). */
export function saysUntil(
  until: string | undefined,
  shown: string | string[] | undefined,
): boolean {
  if (!until || !shown) return false;
  return (Array.isArray(shown) ? shown : [shown]).some((s) => plain(s) === plain(until));
}

/**
 * The level-2 lines under a verdict: validity as plain text, then the stamps. Nothing when neither is
 * sent. `shown` is the line the body already drew; a validity it repeats is not drawn twice.
 */
export function Extras({
  c,
  shown,
  from = 3,
}: {
  c: LayerContent;
  shown?: string | string[];
  from?: number;
}) {
  const until = saysUntil(c.until, shown) ? undefined : c.until;
  if (!until && !c.progress && !c.seal) return null;
  const { progress } = c;
  const text = progress
    ? CUSTOMER_COPY.ofGoal
        .replace('{n}', String(progress.n))
        .replace('{goal}', String(progress.goal))
    : '';
  return (
    <>
      {until ? (
        <p className="ln until stg" style={stg(from)}>
          {until}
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
      {c.seal ? <Seal i={from + 2} /> : null}
    </>
  );
}

/** A level-2 value on a styled or greeting body: the label, the figure, then the note. */
export function ValueLines({
  r,
  from = 2,
}: {
  r: NonNullable<LayerContent['receipt']>;
  from?: number;
}) {
  return (
    <>
      <p className="ln stg" style={stg(from)}>
        {r.label}
      </p>
      <p className="fg stg" style={stg(from + 1)}>
        {r.value}
      </p>
      {r.note ? (
        <p className="ln stg" style={stg(from + 2)}>
          {r.note}
        </p>
      ) : null}
    </>
  );
}
