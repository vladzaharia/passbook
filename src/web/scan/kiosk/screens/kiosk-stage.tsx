import { type CSSProperties, useCallback, useRef, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import type { CameraStatus } from '../../machine/types.ts';
import type { KioskController } from '../controller.ts';
import { entriesOf, offlineDesk } from '../reduce.ts';
import type { KioskState } from '../types.ts';
import { Attract } from './attract.tsx';
import { IdleWarning } from './idle-warning.tsx';
import type { Brand } from './kiosk-chrome.tsx';
import { OpenedCard, ResultCard } from './result-card.tsx';
import { SlateCard } from './slate.tsx';
import { useBurnIn } from './use-burn-in.ts';
import { useKioskInput } from './use-kiosk-input.ts';
import './kiosk-screens.css';
import './kiosk-home.css';
import './kiosk-idle.css';

/** Closed and paused stand dim, so a screen nobody uses does not print into the panel. */
export const dimmed = (state: KioskState): boolean =>
  Boolean(state.halt) ||
  (state.screen.s === 'view' && ['closed', 'paused'].includes(state.screen.view.screen));

/**
 * The kiosk's stage: one screen per core state, the idle warning over it, the camera, wedge and NFC
 * feeding `controller.read`, and a few pixels of drift every five minutes.
 */
export function KioskStage({
  state,
  controller,
  brand,
  accent,
}: {
  state: KioskState;
  controller: Pick<KioskController, 'dispatch' | 'read'>;
  brand: Brand;
  accent?: CSSProperties | undefined;
}) {
  const video = useRef<HTMLVideoElement | null>(null);
  const [camera, setCamera] = useState<CameraStatus>('off');
  const drift = useBurnIn();
  const { dispatch } = controller;
  const scr = state.screen;
  const home = !state.halt && (scr.s === 'home' || scr.s === 'checking');
  const readable = home && entriesOf(state).pass;
  useKioskInput(controller as KioskController, video, readable, useCallback(setCamera, []));
  const body = (() => {
    if (state.halt === 'closed')
      return (
        <SlateCard
          kind="closed"
          title={KIOSK_COPY.state.closed}
          brand={brand}
          dispatch={dispatch}
        />
      );
    if (state.halt === 'paused')
      return (
        <SlateCard
          kind="paused"
          title={KIOSK_COPY.state.paused}
          brand={brand}
          dispatch={dispatch}
        />
      );
    if (scr.s === 'opened') return <OpenedCard brand={brand} />;
    if (scr.s === 'view') {
      const v = scr.view;
      if (v.screen === 'welcome' || v.screen === 'goodbye')
        return <ResultCard view={v} brand={brand} dispatch={dispatch} />;
      const title =
        v.screen === 'closed'
          ? KIOSK_COPY.state.closed
          : v.screen === 'paused'
            ? KIOSK_COPY.state.paused
            : v.screen === 'locked'
              ? KIOSK_COPY.failure.cantCheckIn
              : v.screen === 'see_desk'
                ? KIOSK_COPY.failure.seeDesk
                : null;
      if (title)
        return (
          <SlateCard
            kind={v.screen === 'closed' || v.screen === 'paused' ? v.screen : 'refused'}
            title={title}
            brand={brand}
            dispatch={dispatch}
          />
        );
    }
    if (scr.s === 'home' && offlineDesk(state))
      return (
        <SlateCard
          kind="offline"
          title={KIOSK_COPY.failure.seeDesk}
          brand={brand}
          dispatch={dispatch}
        />
      );
    return (
      <Attract
        state={state}
        brand={brand}
        dispatch={dispatch}
        video={video}
        camera={camera}
        checking={scr.s === 'checking' && scr.visible}
      />
    );
  })();
  return (
    <div
      className="kiosk"
      data-testid="kiosk-root"
      data-screen={scr.s}
      data-dim={dimmed(state) ? '' : undefined}
      style={accent}
      onPointerDown={() => dispatch({ type: 'touch' })}
    >
      <div className="kiosk-shift" style={{ translate: `${drift.x}px ${drift.y}px` }}>
        {body}
      </div>
      {state.idle.warning && !state.halt ? <IdleWarning state={state} dispatch={dispatch} /> : null}
    </div>
  );
}
