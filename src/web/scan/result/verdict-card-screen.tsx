import { CUSTOMER_REASON_SUB, type CustomerSub } from '../../../shared/copy/scan-customer.ts';
import { CustomerBuddy, type CustomerBuddyStatus } from '../live/customer-buddy.tsx';
import { figureSlots } from '../live/customer-draft.ts';
import { ScanOrgLogo } from '../platform/scan-branding.tsx';
import { SCREEN, SCREEN_ANONYMOUS, type ScreenTone } from './screen-look.ts';
import { VerdictGlyph } from './verdict-glyph.tsx';
import '../customer-display.css';
import '../customer-display-draft.css';
import '../customer-display-portrait.css';

const BUDDY: Record<ScreenTone, CustomerBuddyStatus> = {
  ready: 'ready',
  checking: 'checking',
  accepted: 'accepted',
  checkedOut: 'checkedOut',
  rejected: 'needsStaff',
  failed: 'needsStaff',
  attention: 'needsStaff',
  review: 'review',
  undone: 'undone',
  offline: 'checking',
};

/**
 * A Screen's props. There is no `actions`, `onLetIn` or `onCancel`: a Screen never acts, so adding
 * one is a type error. Chrome has the org mark and name, never an avatar.
 */
export interface VerdictScreenProps {
  tone: ScreenTone;
  replay: number;
  brandName: string;
  logoUrl: string | null;
  title?: string | undefined;
  /** An amount under review: the words and the figure, which rolls when it changes. */
  draft?: { label: string; value: string } | undefined;
  /** The draft is fading out: it was cancelled. */
  leaving?: boolean | undefined;
  eyebrow?: string | undefined;
  /** The note line under the title. */
  note?: string | undefined;
  /** A public card's only reason line: one of the allowed customer subs, never free text. */
  sub?: CustomerSub | undefined;
  style?: React.CSSProperties | undefined;
}

/**
 * The Screen render of a verdict, for the Customer screen and Monitor. The outcome reads from across a
 * room by colour, icon and words together. Held and refused cards are anonymous: the words come from
 * the tone, so the person and the reason never reach a public wall.
 */
export function VerdictScreen({
  tone,
  replay,
  brandName,
  logoUrl,
  title,
  draft,
  leaving,
  eyebrow,
  note,
  sub,
  style,
}: VerdictScreenProps) {
  const look = SCREEN[tone];
  const Icon = look.icon;
  const anonymous = SCREEN_ANONYMOUS.includes(tone);
  const words = anonymous ? undefined : title;
  const allowed = sub && (Object.values(CUSTOMER_REASON_SUB) as unknown[]).includes(sub) ? sub : '';
  const line = anonymous ? allowed || look.hint : note || look.hint;
  const eyebrowText = (anonymous ? undefined : eyebrow) || look.eyebrow;
  return (
    <main
      className="cstage"
      data-testid="duo-customer-display"
      data-status={tone}
      data-signal={look.signal}
      style={style}
    >
      <header className="cstage-brand">
        <span className="cstage-brand-mark">
          <ScanOrgLogo
            className="cstage-brand-logo"
            src={logoUrl}
            name=""
            fallback={<span aria-hidden>{brandName.charAt(0) || 'P'}</span>}
          />
        </span>
        <p>{brandName}</p>
      </header>
      <section aria-live="polite" className="cstage-copy" key={`${tone}-${replay}`}>
        <span className="cstage-badge" data-verdict={look.verdict ? '' : undefined} aria-hidden>
          {look.verdict ? (
            <VerdictGlyph kind={look.verdict} size="disc" />
          ) : Icon ? (
            <Icon strokeWidth={2.5} />
          ) : null}
        </span>
        {eyebrowText ? <p className="cstage-eyebrow">{eyebrowText}</p> : null}
        {draft && !anonymous ? (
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
        ) : (
          <h1>{words || look.title}</h1>
        )}
        {line ? <p className="cstage-hint">{line}</p> : null}
      </section>
      <div aria-hidden="true" className="cstage-buddy">
        <CustomerBuddy className="cstage-buddy-art" status={BUDDY[tone]} replay={replay} />
      </div>
    </main>
  );
}
