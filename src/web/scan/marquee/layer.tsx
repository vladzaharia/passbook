import type { ComponentType, ReactNode } from 'react';
import {
  CUSTOMER_COPY,
  CUSTOMER_REASON_SUB,
  type CustomerSub,
} from '../../../shared/copy/scan-customer.ts';
import { CustomerBuddy } from '../live/customer-buddy.tsx';
import { figureSlots } from '../live/customer-draft.ts';
import { ScanOrgLogo } from '../platform/scan-branding.tsx';
import { SCREEN, SCREEN_ANONYMOUS, type ScreenTone } from '../result/screen-look.ts';
import { ClockIcon, Glyph } from './glyphs.tsx';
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
  /** Which preset lays the layer out; unknown or unset is the Validator. */
  preset?: string | undefined;
  /** The details beside the verdict (Split, Desk): label and value pairs. */
  rows?: readonly { label: string; value: string }[] | undefined;
  /** Art for the poster pane (Split, Desk); the fixture art stands in until posters ship. */
  poster?: ReactNode | undefined;
  /** The time of day beside the brand (Desk). */
  clock?: string | undefined;
}

/** A preset lays out the whole layer: it gets the content and whether this is the live layer. */
export type PresetComponent = ComponentType<{ c: LayerContent; live: boolean }>;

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

/** The words a layer shows. A held or refused card never names the person or the reason. */
export function wordsOf(c: LayerContent) {
  const look = SCREEN[c.tone];
  const anonymous = SCREEN_ANONYMOUS.includes(c.tone);
  const allowed =
    c.sub && (Object.values(CUSTOMER_REASON_SUB) as unknown[]).includes(c.sub) ? c.sub : '';
  return {
    words:
      c.tone === 'failed'
        ? CUSTOMER_COPY.refusedLine
        : (anonymous ? undefined : c.title) || look.title,
    greet: anonymous ? '' : c.eyebrow,
    line: anonymous ? allowed || look.hint : c.note || look.hint,
  };
}

export function Body({ c }: { c: LayerContent }) {
  const slot = SLOT[c.tone];
  const { words, greet, line } = wordsOf(c);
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

export function Brand({ c }: { c: LayerContent }) {
  return (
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
  );
}

/** The announced copy: the live layer carries the polite live region, a leaving one has none. */
export function Copy({
  live,
  className,
  children,
}: {
  live: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      {...(live ? { 'aria-live': 'polite' as const } : {})}
      className={`${live ? 'cstage-copy' : 'mq-leaving'}${className ? ` ${className}` : ''}`}
    >
      {children}
    </section>
  );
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
  Preset,
}: {
  c: LayerContent;
  cls: string;
  live: boolean;
  /** A leaving layer that sits on top of the new one while it fades. */
  over?: boolean;
  Preset?: PresetComponent | undefined;
}) {
  const slot = SLOT[c.tone];
  return (
    <div
      className={`layer ${cls}`}
      data-tone={slot.tone || undefined}
      data-bg={slot.bg}
      data-slot={slot.kind}
      data-preset={Preset ? c.preset : undefined}
      {...(over ? { 'data-under': '' } : {})}
      {...(live ? {} : { 'aria-hidden': true })}
    >
      {Preset ? (
        <Preset c={c} live={live} />
      ) : (
        <>
          <Brand c={c} />
          <Copy live={live}>
            <Body c={c} />
          </Copy>
        </>
      )}
      {slot.frame ? (
        <>
          <i className="bloom" />
          <div className="fr" />
        </>
      ) : null}
    </div>
  );
}
