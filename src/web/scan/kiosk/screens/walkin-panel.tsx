import { ArrowRight, LogIn } from 'lucide-react';
import { useState } from 'react';
import type { KioskConfig } from '../../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { lastStep, stepReady } from '../reduce-walkin.ts';
import type { KioskScreen, KioskState } from '../types.ts';
import { type Dispatch, fill, KioskButton } from './kiosk-chrome.tsx';
import { PanelNote, PanelShell } from './panel-shell.tsx';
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
  orgName,
  dispatch,
}: {
  state: KioskState;
  screen: Walkin;
  orgName: string;
  dispatch: Dispatch;
}) {
  const [keys, setKeys] = useState<HTMLDivElement | null>(null);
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
  const online = state.net.online;
  const slot = i === last && !picker ? null : <div ref={setKeys} className="kwalk-keys" />;
  const footOf = picker ? (
    slot
  ) : i === last ? (
    <>
      {screen.failed || !online ? <PanelNote>{KIOSK_COPY.walkIn.retry}</PanelNote> : null}
      <KioskButton
        full
        testId="kiosk-walkin-go"
        icon={<LogIn aria-hidden />}
        disabled={screen.sending || !online}
        onClick={() => dispatch({ type: 'walkInGo', key: globalThis.crypto.randomUUID() })}
      >
        {KIOSK_COPY.walkIn.checkIn}
      </KioskButton>
    </>
  ) : (
    <>
      {slot}
      <KioskButton
        full
        testId="kiosk-walkin-next"
        icon={<ArrowRight aria-hidden />}
        disabled={!ready}
        onClick={() => dispatch({ type: 'walkInNext' })}
      >
        {KIOSK_COPY.walkIn.next}
      </KioskButton>
    </>
  );
  const back = () => dispatch(i === 0 && !picker ? { type: 'done' } : { type: 'walkInBack' });
  return (
    <PanelShell
      testId="kiosk-walkin"
      title={title}
      fixed
      foot={footOf}
      focusKey={picker ? 'pick' : i}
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
          <WalkinHost
            picker={picker}
            searches={state.hostSearches}
            hostId={screen.draft.hostId}
            keys={keys}
            dispatch={dispatch}
          />
        ) : i === 0 ? (
          <WalkinDetails state={state} screen={screen} cfg={cfg} keys={keys} dispatch={dispatch} />
        ) : text ? (
          <WalkinAgreement
            key={text.versionId}
            text={text}
            draft={screen.draft}
            keys={keys}
            dispatch={dispatch}
          />
        ) : (
          <WalkinReview screen={screen} cfg={cfg} orgName={orgName} dispatch={dispatch} />
        )}
      </div>
    </PanelShell>
  );
}
