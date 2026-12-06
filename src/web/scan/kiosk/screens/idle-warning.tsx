import { Hand } from 'lucide-react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import type { KioskState } from '../types.ts';
import { type Dispatch, KioskButton } from './kiosk-chrome.tsx';

/** "Still there?" over the blurred stage, with the seconds left until the reset. */
export function IdleWarning({ state, dispatch }: { state: KioskState; dispatch: Dispatch }) {
  const cfg = state.config?.idle ?? { warnS: 20, resetS: 30 };
  // The core ticks each second while this shows, so the count follows the injected clock.
  const shown = Math.max(0, cfg.resetS - Math.floor((state.now - state.idle.lastInputAt) / 1000));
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
        <h2>
          <Hand aria-hidden className="kiosk-idle-hand" />
          {KIOSK_COPY.state.still}
        </h2>
        <div className="kiosk-idle-actions">
          <KioskButton full tone="quiet" onClick={() => dispatch({ type: 'done' })}>
            {KIOSK_COPY.state.startOver}
          </KioskButton>
          <KioskButton full onClick={() => dispatch({ type: 'touch' })} testId="kiosk-keep-going">
            {KIOSK_COPY.state.keepGoing}
          </KioskButton>
        </div>
      </div>
    </div>
  );
}
