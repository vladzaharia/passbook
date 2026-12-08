import { LifeBuoy } from 'lucide-react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import type { KioskScreen } from '../types.ts';
import { type Brand, type Dispatch, KioskBrand, KioskBuddy, KioskButton } from './kiosk-chrome.tsx';
import { sameLine } from './same-line.ts';

type HelpScreen = Extract<KioskScreen, { s: 'help' }>;

/**
 * The guest's wait for a help request or a remote approval (K-D18, K-D20). Help that nobody can reach shows the
 * unstaffed text, never a promise. No name and no reason shows here, and Cancel ends the request.
 */
export function HelpCard({
  screen,
  brand,
  unstaffedText,
  dispatch,
  sceneBuddy = false,
}: {
  screen: HelpScreen;
  brand: Brand;
  unstaffedText: string;
  dispatch: Dispatch;
  /** The scene layer is live: its Buddy takes the seat, so the CSS one steps aside. */
  sceneBuddy?: boolean;
}) {
  const admit = screen.topic === 'kiosk_admit';
  const nobody = !admit && screen.phase !== 'raising' && !screen.onTheWay;
  const title =
    screen.phase === 'raising'
      ? KIOSK_COPY.help.asking
      : admit
        ? KIOSK_COPY.help.approval
        : nobody
          ? KIOSK_COPY.failure.seeDesk
          : KIOSK_COPY.help.title;
  const note = nobody
    ? sameLine(unstaffedText, title)
      ? null
      : unstaffedText
    : !admit && screen.onTheWay
      ? KIOSK_COPY.help.coming
      : null;
  return (
    <main
      className="kview kiosk-slate"
      data-testid="kiosk-help-card"
      data-kiosk-screen="help"
      data-phase={screen.phase}
      data-signal="slate"
      data-calm=""
    >
      <KioskBrand brand={brand} />
      <section aria-live="polite" className="kview-stage">
        <span className="kview-badge" aria-hidden>
          <LifeBuoy strokeWidth={2.5} />
        </span>
        {sceneBuddy ? (
          <div className="kview-buddy kview-buddy-seat" aria-hidden />
        ) : (
          <KioskBuddy status="review" />
        )}
        <div className="kview-head" data-keep="words">
          <h1 className="kview-title">{title}</h1>
          {note ? <p className="kview-sub">{note}</p> : null}
        </div>
      </section>
      <div className="kview-actions" data-keep="actions">
        <KioskButton
          full
          tone="quiet"
          onClick={() => dispatch({ type: 'done' })}
          testId="kiosk-help-cancel"
        >
          {KIOSK_COPY.help.cancel}
        </KioskButton>
      </div>
    </main>
  );
}
