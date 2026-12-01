import { Hand, LifeBuoy, Moon, Pause, RotateCcw } from 'lucide-react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import {
  type Brand,
  type Dispatch,
  KioskBrand,
  KioskBuddy,
  KioskButton,
  OK_HOLD,
} from './kiosk-chrome.tsx';
import type { KioskPanels } from './panels.ts';

export type SlateKind = 'refused' | 'locked' | 'closed' | 'paused' | 'offline';

const LOOK = {
  refused: { Icon: Hand, buddy: 'needsStaff' },
  locked: { Icon: Hand, buddy: 'needsStaff' },
  closed: { Icon: Moon, buddy: 'undone' },
  paused: { Icon: Pause, buddy: 'undone' },
  offline: { Icon: Hand, buddy: 'needsStaff' },
} as const;

/**
 * Every refusal, closed, paused and offline share this card: slate, one title, no reason and no
 * name. Refusals offer help and Done (a locked one, help and Try again); offline offers help; the rest
 * stand alone.
 */
export function SlateCard({
  kind,
  title,
  brand,
  dispatch,
  panels,
  note,
}: {
  kind: SlateKind;
  title: string;
  brand: Brand;
  dispatch: Dispatch;
  panels: KioskPanels;
  /** One line under the title, such as when a closed kiosk opens. */
  note?: string | null | undefined;
}) {
  const { Icon, buddy } = LOOK[kind];
  const locked = kind === 'locked';
  const refused = kind === 'refused' || locked || kind === 'offline';
  const help = panels.help ? (
    <KioskButton
      full
      tone={locked ? 'primary' : 'quiet'}
      onClick={() => dispatch({ type: 'open', to: 'help' })}
      testId="kiosk-help"
    >
      <LifeBuoy aria-hidden />
      {KIOSK_COPY.home.help}
    </KioskButton>
  ) : null;
  const heading = (
    <>
      {refused ? (
        <p className="cstage-eyebrow kview-eyebrow" aria-hidden>
          &nbsp;
        </p>
      ) : null}
      <h1 className="kview-title">{title}</h1>
      {note ? <p className="kview-sub">{note}</p> : null}
    </>
  );
  return (
    <main
      className="kview kiosk-slate"
      data-testid="kiosk-slate"
      data-kiosk-screen={kind}
      data-signal="slate"
      data-calm={refused ? undefined : ''}
    >
      <KioskBrand brand={brand} />
      {refused ? <div className="kview-head">{heading}</div> : null}
      <section aria-live="polite" className="kview-stage">
        <span className="kview-badge" aria-hidden>
          <Icon strokeWidth={2.5} />
        </span>
        <KioskBuddy status={buddy} />
        {refused ? null : <div className="kview-head">{heading}</div>}
      </section>
      {refused && (help || kind !== 'offline') ? (
        <div className="kview-actions" data-pair>
          {help}
          {kind === 'offline' ? null : (
            <KioskButton
              full
              tone="quiet"
              hold={OK_HOLD}
              onClick={() => dispatch({ type: 'done' })}
              testId="kiosk-done"
            >
              {locked ? <RotateCcw aria-hidden /> : null}
              {locked ? KIOSK_COPY.findMe.tryAgain : KIOSK_COPY.handoff.done}
            </KioskButton>
          )}
        </div>
      ) : null}
    </main>
  );
}
