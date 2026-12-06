import { CUSTOMER_REASON_SUB, type CustomerSub } from '../../../shared/copy/scan-customer.ts';
import { figureSlots } from '../live/customer-draft.ts';
import { ScanOrgLogo } from '../platform/scan-branding.tsx';
import { SCREEN, SCREEN_ANONYMOUS, type ScreenTone } from '../result/screen-look.ts';
import { ClockIcon, Glyph } from './glyphs.tsx';
import { DEFAULT_READER_EDGE, type ReaderEdge } from './idle.ts';
import { IdleBody, PausedBody } from './idle.tsx';
import { SLOT } from './slots.ts';

/** What one layer says. The old layer keeps its own copy of these while it leaves. */
export interface LayerContent {
  tone: ScreenTone;
  replay: number;
  brandName: string;
  logoUrl: string | null;
  title?: string | undefined;
  draft?: { label: string; value: string } | undefined;
  leaving?: boolean | undefined;
  eyebrow?: string | undefined;
  note?: string | undefined;
  sub?: CustomerSub | undefined;
  /** Staff paused the screen: "Back soon", no data, no cue. */
  paused?: boolean | undefined;
  /** The edge that faces the reader. Top until the contract carries it. */
  edge?: ReaderEdge | undefined;
  /** The device reports NFC: the cue adds Tap. */
  nfc?: boolean | undefined;
}

const stg = (i: number) => ({ '--i': i }) as React.CSSProperties;

function Draft({
  draft,
  leaving,
}: {
  draft: { label: string; value: string };
  leaving?: boolean | undefined;
}) {
  return (
    <h1
      className="cstage-draft"
      data-testid="customer-draft"
      aria-atomic="true"
      {...(leaving ? { 'data-leaving': '' } : {})}
    >
      {draft.label ? (
        <span className="cstage-draft-label" aria-hidden="true">
          {draft.label}{' '}
        </span>
      ) : null}
      <span className="sr-only">{`${draft.label} ${draft.value}`.trim()}</span>
      <span className="cstage-draft-figure" aria-hidden="true">
        {figureSlots(draft.value).map(({ char, slot }) => (
          <span key={`${slot}-${char}`} className="cstage-digit">
            {char}
          </span>
        ))}
      </span>
    </h1>
  );
}

function Body({ c }: { c: LayerContent }) {
  const look = SCREEN[c.tone];
  const slot = SLOT[c.tone];
  const anonymous = SCREEN_ANONYMOUS.includes(c.tone);
  const allowed =
    c.sub && (Object.values(CUSTOMER_REASON_SUB) as unknown[]).includes(c.sub) ? c.sub : '';
  const words = (anonymous ? undefined : c.title) || look.title;
  const greet = anonymous ? '' : c.eyebrow;
  const line = anonymous ? allowed || look.hint : c.note || look.hint;
  switch (slot.kind) {
    case 'idle':
      return c.paused ? (
        <PausedBody replay={c.replay} />
      ) : (
        <IdleBody
          words={anonymous ? undefined : c.title}
          replay={c.replay}
          edge={c.edge ?? DEFAULT_READER_EDGE}
          nfc={c.nfc ?? false}
        />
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
  return (
    <div
      className={`layer ${cls}`}
      data-tone={slot.tone || undefined}
      data-bg={slot.bg}
      data-slot={slot.kind}
      data-edge={slot.kind === 'idle' && !c.paused ? (c.edge ?? DEFAULT_READER_EDGE) : undefined}
      {...(over ? { 'data-under': '' } : {})}
      {...(live ? {} : { 'aria-hidden': true })}
    >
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
