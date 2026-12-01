import { CircleSlash, Moon, Pause, WifiOff } from 'lucide-react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import {
  type Brand,
  type Dispatch,
  KioskBrand,
  KioskBuddy,
  KioskButton,
  OK_HOLD,
} from './kiosk-chrome.tsx';

export type SlateKind = 'refused' | 'closed' | 'paused' | 'offline';

const LOOK = {
  refused: { Icon: CircleSlash, buddy: 'needsStaff' },
  closed: { Icon: Moon, buddy: 'undone' },
  paused: { Icon: Pause, buddy: 'undone' },
  offline: { Icon: WifiOff, buddy: 'needsStaff' },
} as const;

/**
 * Every refusal, closed, paused and offline share this card: slate, one title, no reason and no
 * name. Refusals offer help and Done; the rest stand alone.
 */
export function SlateCard({
  kind,
  title,
  brand,
  dispatch,
  helpOffered = true,
}: {
  kind: SlateKind;
  title: string;
  brand: Brand;
  dispatch: Dispatch;
  helpOffered?: boolean;
}) {
  const { Icon, buddy } = LOOK[kind];
  return (
    <main
      className="cstage kiosk-slate"
      data-testid="kiosk-slate"
      data-kiosk-screen={kind}
      data-signal="slate"
    >
      <KioskBrand brand={brand} />
      <section aria-live="polite" className="cstage-copy">
        <span className="cstage-badge" aria-hidden>
          <Icon strokeWidth={2.5} />
        </span>
        <h1>{title}</h1>
        {kind === 'refused' ? (
          <div className="kiosk-actions">
            {helpOffered ? (
              <KioskButton
                onClick={() => dispatch({ type: 'open', to: 'help' })}
                testId="kiosk-help"
              >
                {KIOSK_COPY.home.help}
              </KioskButton>
            ) : null}
            <KioskButton
              tone="quiet"
              hold={OK_HOLD}
              onClick={() => dispatch({ type: 'done' })}
              testId="kiosk-done"
            >
              {KIOSK_COPY.handoff.done}
            </KioskButton>
          </div>
        ) : null}
      </section>
      <KioskBuddy status={buddy} />
    </main>
  );
}
