import { CUSTOMER_REASON_SUB } from '../../../../shared/copy/scan-customer.ts';
import { SCREEN_ANONYMOUS } from '../../result/screen-look.ts';
import { Extras } from '../extras.tsx';
import { ClockIcon } from '../glyphs.tsx';
import type { LayerContent, LayerHooks } from '../presets/types.ts';
import { VerdictGlyph } from './verdict-glyphs.tsx';

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

/** The one reason sub a public card may carry; nothing else ever shows on a desk or a hold. */
export function allowedSub(c: LayerContent): string {
  return c.sub && (Object.values(CUSTOMER_REASON_SUB) as unknown[]).includes(c.sub) ? c.sub : '';
}

/** What sits under the word: the allowed sub on a desk, the lane on a go, nothing on a hold. */
export function verdictLine(c: LayerContent, h: LayerHooks): string {
  const v = h.v;
  if (!v || v.slot === 'hold' || v.slot === 'offline') return '';
  if (v.slot === 'desk') return allowedSub(c);
  // A partial says why it is amber ("Balance $0.00"), whatever the style.
  if (v.slot === 'partial' && c.note) return c.note;
  if (v.sub) return v.sub;
  if (SCREEN_ANONYMOUS.includes(c.tone)) return '';
  return h.style === 'v1' || h.style === 'v8' ? c.note || '' : '';
}

/** V1 keeps the greeting under the word; every other style carries its own. */
export function verdictGreet(c: LayerContent, h: LayerHooks): string {
  const v = h.v;
  if (!v || h.style !== 'v1' || v.slot === 'hold' || v.slot === 'offline') return '';
  return SCREEN_ANONYMOUS.includes(c.tone) ? '' : (c.eyebrow ?? '');
}

/** A styled verdict: the glyph, the word and at most one line. Words come from CUSTOMER_VERDICT_COPY. */
export function VerdictBody({ c, h }: { c: LayerContent; h: LayerHooks }) {
  const v = h.v;
  if (!v) return null;
  const line = verdictLine(c, h);
  const greet = verdictGreet(c, h);
  return (
    <div className={`bdy vs-${h.style}`}>
      {v.glyph ? (
        <VerdictGlyph name={v.glyph} route={v.route} partial={v.slot === 'partial'} />
      ) : null}
      <div className="tx">
        {v.kicker ? (
          <p className="kk stg" style={stg(0)}>
            {v.kicker}
          </p>
        ) : null}
        <h1 className="hl stg word" style={stg(0)}>
          {v.word}
        </h1>
        {greet ? (
          <p className="gw stg" style={stg(1)}>
            {greet}
          </p>
        ) : null}
        {line ? (
          <p className={`${h.style === 'v8' && !v.sub ? 'ln' : 'sb'} stg`} style={stg(2)}>
            {h.style === 'v8' && !v.sub ? <ClockIcon /> : null}
            {line}
          </p>
        ) : null}
        {v.slot === 'value' && c.receipt ? (
          <>
            <p className="ln stg" style={stg(2)}>
              {c.receipt.label}
            </p>
            <p className="fg stg" style={stg(3)}>
              {c.receipt.value}
            </p>
            {c.receipt.note ? (
              <p className="ln stg" style={stg(4)}>
                {c.receipt.note}
              </p>
            ) : null}
          </>
        ) : null}
        {v.slot === 'in' || v.slot === 'partial' || v.slot === 'value' ? (
          <Extras c={c} shown={v.slot === 'value' ? c.receipt?.note : line} />
        ) : null}
      </div>
    </div>
  );
}
