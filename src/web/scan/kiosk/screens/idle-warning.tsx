import { useEffect, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import type { KioskState } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';

/** "Still there?" over the blurred stage, with the seconds left until the reset. */
export function IdleWarning({ state, dispatch }: { state: KioskState; dispatch: Dispatch }) {
  const cfg = state.config?.idle ?? { warnS: 20, resetS: 30 };
  const [shown, setShown] = useState(() =>
    Math.max(0, cfg.resetS - Math.floor((state.now - state.idle.lastInputAt) / 1000)),
  );
  useEffect(() => {
    const t = setInterval(() => setShown((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, []);
  const total = Math.max(1, cfg.resetS - cfg.warnS);
  return (
    <div className="kiosk-idle" role="alertdialog" aria-label={KIOSK_COPY.state.still}>
      <div className="kiosk-idle-card" data-testid="kiosk-idle">
        <span
          className="kiosk-idle-ring"
          style={{ '--kiosk-left': Math.min(1, shown / total) } as React.CSSProperties}
        >
          <b>{shown}</b>
        </span>
        <h2>{KIOSK_COPY.state.still}</h2>
        <div className="kiosk-actions">
          <KioskButton tone="quiet" onClick={() => dispatch({ type: 'done' })}>
            {KIOSK_COPY.state.startOver}
          </KioskButton>
          <KioskButton onClick={() => dispatch({ type: 'touch' })} testId="kiosk-keep-going">
            {KIOSK_COPY.state.keepGoing}
          </KioskButton>
        </div>
      </div>
    </div>
  );
}
