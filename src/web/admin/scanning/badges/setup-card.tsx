import { createPortal } from 'react-dom';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { SETUP_FRAGMENT_KEY, SETUP_ROUTE_PATH } from '@/web/lib/setup-code.ts';
import { useJoinQr } from '../../templates/join/join-qr.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import './setup-card.css';

/** The card's QR: the setup route for this badge, with the code in the fragment no request carries. */
export function setupCardUrl(origin: string, badgeId: string, code: string): string {
  const query = new URLSearchParams({ badge: badgeId });
  const fragment = new URLSearchParams({ [SETUP_FRAGMENT_KEY]: code });
  return `${origin}${SETUP_ROUTE_PATH}?${query}#${fragment}`;
}

/** The first word of a name: the card names no surname, role or email. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

export interface SetupCardProps {
  badgeId: string;
  name: string;
  org: string;
  code: string;
  expires: string;
  test: boolean;
}

/** The printed card, portalled to the body and shown only when printing. */
export function SetupCard({ badgeId, name, org, code, expires, test }: SetupCardProps) {
  const qr = useJoinQr(setupCardUrl(window.location.origin, badgeId, code));
  return createPortal(
    <div className="bo-print" data-testid="setup-card">
      <article className="bo-card" data-mode={test ? 'test' : 'live'}>
        <span aria-hidden className="bo-cut bo-cut--tl" />
        <span aria-hidden className="bo-cut bo-cut--tr" />
        <span aria-hidden className="bo-cut bo-cut--bl" />
        <span aria-hidden className="bo-cut bo-cut--br" />
        <header className="bo-card__head">
          <span className="bo-card__org">{org}</span>
          <span className="bo-card__kind">{C.cardTitle}</span>
        </header>
        <div className="bo-card__name">{firstName(name)}</div>
        <div className="bo-card__body">
          {qr.src ? <img className="bo-card__qr" src={qr.src} alt="" /> : <span />}
          <div>
            <div className="bo-card__code">{code}</div>
            <div className="bo-card__expires">
              {BADGE_SETUP_COPY.expires} {expires}
            </div>
            {test ? <span className="bo-card__test">Test badge</span> : null}
          </div>
        </div>
        <ol className="bo-card__steps">
          {C.cardSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <footer className="bo-card__foot">
          <strong>{BADGE_SETUP_COPY.cardNoShare}.</strong>
          <span>{window.location.host}</span>
        </footer>
      </article>
    </div>,
    document.body,
  );
}
