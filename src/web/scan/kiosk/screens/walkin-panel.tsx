import { ArrowRight } from 'lucide-react';
import type { KioskConfig } from '../../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { lastStep, stepReady } from '../reduce-walkin.ts';
import type { KioskScreen, KioskState } from '../types.ts';
import { type Dispatch, fill, KioskButton } from './kiosk-chrome.tsx';
import { PanelShell } from './panel-shell.tsx';
import { WalkinAgreement } from './walkin-agreement.tsx';
import { WalkinDetails } from './walkin-details.tsx';
import { WalkinHost } from './walkin-host.tsx';
import { WalkinReview } from './walkin-review.tsx';
import './walkin.css';

type Walkin = Extract<KioskScreen, { s: 'walkin' }>;
export type WalkinSettings = NonNullable<KioskConfig['walkIn']>;

/** New here: details, each agreement, then a review. One panel, one height, a step bar over it. */
export function WalkinPanel({
  state,
  screen,
  dispatch,
}: {
  state: KioskState;
  screen: Walkin;
  dispatch: Dispatch;
}) {
  const cfg = state.config?.walkIn;
  if (!cfg) return null;
  const { i, picker } = screen;
  const last = lastStep(cfg);
  const text = i > 0 && i < last ? cfg.agreements[i - 1] : undefined;
  const title = picker
    ? KIOSK_COPY.walkIn.visiting
    : i === 0
      ? KIOSK_COPY.walkIn.details
      : text
        ? text.title
        : KIOSK_COPY.walkIn.review;
  const ready = stepReady(state, screen);
  const back = () => dispatch(i === 0 && !picker ? { type: 'done' } : { type: 'walkInBack' });
  return (
    <PanelShell
      testId="kiosk-walkin"
      title={title}
      fixed
      onBack={back}
      aside={
        <p className="kwalk-step" data-testid="kiosk-walkin-step">
          {fill(KIOSK_COPY.walkIn.stepOf, { n: String(i + 1), m: String(last + 1) })}
        </p>
      }
    >
      <progress
        className="kwalk-bar"
        aria-hidden
        max={last + 1}
        value={i + 1}
        data-testid="kiosk-walkin-bar"
      />
      <div className="kpanel-form kwalk-body" data-step={i === last ? 'review' : i}>
        {picker ? (
          <WalkinHost picker={picker} hostId={screen.draft.hostId} dispatch={dispatch} />
        ) : i === 0 ? (
          <WalkinDetails state={state} screen={screen} cfg={cfg} dispatch={dispatch} />
        ) : text ? (
          <WalkinAgreement text={text} draft={screen.draft} dispatch={dispatch} />
        ) : (
          <WalkinReview state={state} screen={screen} cfg={cfg} dispatch={dispatch} />
        )}
        {picker || i === last ? null : (
          <div className="kpanel-foot" data-solo="">
            <KioskButton
              full
              testId="kiosk-walkin-next"
              icon={<ArrowRight aria-hidden />}
              disabled={!ready}
              onClick={() => dispatch({ type: 'walkInNext' })}
            >
              {KIOSK_COPY.walkIn.next}
            </KioskButton>
          </div>
        )}
      </div>
    </PanelShell>
  );
}
