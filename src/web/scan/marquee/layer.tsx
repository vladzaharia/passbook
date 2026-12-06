import { CustomerBuddy } from '../live/customer-buddy.tsx';
import { ScanOrgLogo } from '../platform/scan-branding.tsx';
import type { LayerContent } from './content.ts';
import { Draft } from './draft.tsx';
import { ClockIcon, Glyph } from './glyphs.tsx';
import { PRESETS } from './presets/index.ts';
import { SLOT } from './slots.ts';
import { slotWords } from './words.ts';

export type { LayerContent } from './content.ts';

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

function Body({ c }: { c: LayerContent }) {
  const preset = c.preset ? PRESETS[c.preset] : undefined;
  const { slot, words, greet, line } = slotWords(c);
  if (preset) return <preset.Body c={c} />;
  switch (slot.kind) {
    case 'idle':
      return (
        <div className="bdy">
          <div className="tx">
            <h1 className="hl">{words}</h1>
          </div>
          <div aria-hidden="true" className="cstage-buddy">
            <CustomerBuddy className="cstage-buddy-art" status="ready" replay={c.replay} />
          </div>
        </div>
      );
    case 'reading':
      return (
        <div className="bdy">
          <div className="ld" aria-hidden="true" />
          <p className="eb late">{words}</p>
        </div>
      );
    case 'review':
      return (
        <div className="bdy">
          {c.draft ? (
            <div className="rv">
              {greet ? <p className="gw">{greet}</p> : null}
              <Draft draft={c.draft} leaving={c.leaving} />
              {line ? <p className="sb">{line}</p> : null}
            </div>
          ) : (
            <>
              <div className="ld" aria-hidden="true" />
              <p className="eb late">{words}</p>
            </>
          )}
        </div>
      );
    default:
      return (
        <div className="bdy">
          {slot.glyph ? <Glyph name={slot.glyph} /> : null}
          <div className="tx">
            <h1 className="hl stg" style={stg(0)}>
              {words}
            </h1>
            {greet ? (
              <p className="gw stg" style={stg(1)}>
                {greet}
              </p>
            ) : null}
            {line ? (
              <p className="ln stg" style={stg(2)}>
                {slot.kind === 'in' ? <ClockIcon /> : null}
                {line}
              </p>
            ) : null}
          </div>
        </div>
      );
  }
}

/**
 * One full-display layer: brand header, the verdict body, and the frame. The live one carries the
 * announced `.cstage-copy`; a leaving one is hidden from assistive tech and has no live region.
 */
export function Layer({
  c,
  cls,
  live,
  over,
}: {
  c: LayerContent;
  cls: string;
  live: boolean;
  /** A leaving layer that sits on top of the new one while it fades. */
  over?: boolean;
}) {
  const slot = SLOT[c.tone];
  const preset = c.preset ? PRESETS[c.preset] : undefined;
  return (
    <div
      className={`layer ${cls}${preset ? ` ${preset.cls}` : ''}`}
      data-tone={slot.tone || undefined}
      data-bg={slot.bg}
      data-slot={slot.kind}
      {...(over ? { 'data-under': '' } : {})}
      {...(live ? {} : { 'aria-hidden': true })}
    >
      {preset && !preset.header ? null : (
        <header className="cstage-brand">
          <span className="cstage-brand-mark">
            <ScanOrgLogo
              className="cstage-brand-logo"
              src={c.logoUrl}
              name=""
              fallback={<span aria-hidden>{c.brandName.charAt(0) || 'P'}</span>}
            />
          </span>
          <p>{c.brandName}</p>
        </header>
      )}
      <section
        {...(live ? { 'aria-live': 'polite' as const } : {})}
        className={live ? 'cstage-copy' : 'mq-leaving'}
      >
        <Body c={c} />
      </section>
      {slot.frame ? (
        <>
          <i className="bloom" />
          <div className="fr" />
        </>
      ) : null}
    </div>
  );
}
