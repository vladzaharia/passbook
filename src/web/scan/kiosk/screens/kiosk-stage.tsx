import { type CSSProperties, useCallback, useMemo, useRef, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { opensLine } from '../../../../shared/next-open.ts';
import type { RawRead } from '../../input/types.ts';
import type { CameraStatus } from '../../machine/types.ts';
import { CheckingHandoff } from '../../ui/checking/checking-handoff.tsx';
import type { KioskController } from '../controller.ts';
import { entriesOf, offlineDesk } from '../reduce.ts';
import { STALE_CODE } from '../reduce-approve.ts';
import type { KioskState } from '../types.ts';
import { ApprovePanel } from './approve-panel.tsx';
import { Attract } from './attract.tsx';
import { GuestPanel, panelOpen } from './guest-panel.tsx';
import { HelpCard } from './help-card.tsx';
import { IdleWarning } from './idle-warning.tsx';
import { type Brand, KioskBrand, KioskBuddy } from './kiosk-chrome.tsx';
import { OpenedCard, ResultCard } from './kiosk-greeting-card.tsx';
import { KIOSK_PANELS, type KioskPanels } from './panels.ts';
import { sameLine } from './same-line.ts';
import { SlateCard } from './slate.tsx';
import { StaffHotspot } from './staff-hotspot.tsx';
import { StaffPanel } from './staff-panel.tsx';
import { useBurnIn } from './use-burn-in.ts';
import { useKioskBrightness } from './use-kiosk-brightness.ts';
import { nfcWired, useKioskInput } from './use-kiosk-input.ts';
import '../../marquee/shared.css';
import './kiosk-screens.css';
import './kiosk-home.css';
import { useKioskCue } from './use-kiosk-cue.ts';
import './kiosk-view.css';
import './kiosk-view-short.css';
import './kiosk-idle.css';
import './kiosk-controls.css';

/** Closed and lapsed stand dim, so a screen nobody uses does not print into the panel. Paused is not dimmed: dimming belongs to the burn-in rule. */
export const dimmed = (state: KioskState): boolean =>
  state.halt === 'closed' ||
  state.halt === 'suspended' ||
  (state.screen.s === 'view' && state.screen.view.screen === 'closed');

function makeVideo(): HTMLVideoElement {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.className = 'kiosk-finder-video';
  v.setAttribute('aria-hidden', 'true');
  return v;
}

/**
 * The kiosk's stage: one screen per core state, the idle warning over it, the camera, wedge and NFC
 * feeding `controller.read`, and a few pixels of drift every five minutes.
 */
export function KioskStage({
  state,
  controller,
  brand,
  accent,
  panels = KIOSK_PANELS,
}: {
  state: KioskState;
  controller: Pick<KioskController, 'dispatch' | 'read'> & {
    staff?: KioskController['staff'];
    profileCustomer?: KioskController['profileCustomer'];
    askAdmit?: KioskController['askAdmit'];
  };
  brand: Brand;
  accent?: CSSProperties | undefined;
  panels?: KioskPanels;
}) {
  // One preview element for the stage's life: the camera never restarts between guests.
  const [el] = useState(makeVideo);
  const video = useMemo(() => ({ current: el }), [el]);
  const park = useRef<HTMLDivElement | null>(null);
  const [camera, setCamera] = useState<CameraStatus>('off');
  const drift = useBurnIn();
  useKioskCue(state);
  useKioskBrightness(state);
  const { dispatch } = controller;
  const scr = state.screen;
  // A pass scanned while a panel is open interrupts it: the core wipes the panel and reads the pass.
  const onScreen =
    scr.s === 'home' ||
    scr.s === 'checking' ||
    scr.s === 'view' ||
    scr.s === 'opened' ||
    (scr.s === 'profile' && scr.step === 'receipt') ||
    scr.s === 'lookup' ||
    scr.s === 'code' ||
    scr.s === 'walkin';
  // Offline past the grace, with no roster to scan from, the guest is sent to the desk: input is off.
  const desk = offlineDesk(state) && !state.rosterQualifies;
  const readable =
    state.halt !== 'paused' &&
    state.halt !== 'suspended' &&
    onScreen &&
    entriesOf(state).pass &&
    !desk;
  const nfc = readable && Boolean(state.config?.nfcReader.use) && nfcWired();
  const refused =
    scr.s === 'view' && (scr.view.screen === 'see_desk' || scr.view.screen === 'locked');
  // The staff pad reads a badge too (K2g), until a read asks for its PIN.
  const badgeReadable =
    (scr.s === 'staff' && scr.phase === 'pin' && scr.challenge === null) ||
    (scr.s === 'approve' && scr.error === STALE_CODE);
  const managerTap =
    scr.s === 'manager' && (scr.step === 'tap' || scr.step === 'cardTap') && nfcWired();
  const candidate = useCallback(
    (raw: RawRead) => {
      if (raw.method === 'nfc' && raw.tag)
        dispatch({ type: 'managerTap', epoch: state.epoch, tag: raw.tag });
    },
    [dispatch, state.epoch],
  );
  useKioskInput(
    controller,
    video,
    readable || badgeReadable || managerTap,
    useCallback(setCamera, []),
    refused,
    managerTap ? candidate : undefined,
  );
  const cfg = state.config;
  const opens = cfg ? opensLine(cfg.hours, cfg.timeZone, state.now) : null;
  const body = (() => {
    if (scr.s === 'profile' || scr.s === 'manager')
      return (
        <div className="kview kiosk-profile-brand" aria-hidden>
          <KioskBrand brand={brand} />
          <KioskBuddy status="ready" />
        </div>
      );
    if (state.halt === 'closed')
      return (
        <SlateCard
          kind="closed"
          title={KIOSK_COPY.state.closed}
          note={opens}
          brand={brand}
          dispatch={dispatch}
          panels={panels}
        />
      );
    if (state.halt === 'suspended')
      return (
        <SlateCard
          kind="closed"
          title={KIOSK_COPY.failure.seeDesk}
          brand={brand}
          dispatch={dispatch}
          panels={panels}
        />
      );
    if (state.halt === 'paused')
      return (
        <SlateCard
          kind="paused"
          title={KIOSK_COPY.state.paused}
          brand={brand}
          dispatch={dispatch}
          panels={panels}
        />
      );
    if (scr.s === 'approve')
      return (
        <SlateCard
          kind="refused"
          title={KIOSK_COPY.failure.seeDesk}
          brand={brand}
          dispatch={dispatch}
          panels={panels}
        />
      );
    if (scr.s === 'opened') return <OpenedCard brand={brand} />;
    if (scr.s === 'help')
      return (
        <HelpCard
          screen={scr}
          brand={brand}
          unstaffedText={cfg?.help.unstaffedText ?? ''}
          dispatch={dispatch}
        />
      );
    if (scr.s === 'view') {
      const v = scr.view;
      if (v.screen === 'welcome' || v.screen === 'goodbye')
        return (
          <ResultCard
            view={v}
            brand={brand}
            dispatch={dispatch}
            now={state.now}
            liveCode={Boolean(cfg?.screen?.liveCodeMark) && state.net.online}
            receiptOffer={
              state.net.online && cfg?.mode === 'test' && scr.via === 'pass'
                ? state.epoch
                : undefined
            }
          />
        );
      const title =
        v.screen === 'closed'
          ? KIOSK_COPY.state.closed
          : v.screen === 'paused'
            ? KIOSK_COPY.state.paused
            : v.screen === 'locked'
              ? KIOSK_COPY.findMe.lockedTitle
              : v.screen === 'see_desk' ||
                  ((v.screen === 'choose' || v.screen === 'partial') && !panelOpen(state))
                ? KIOSK_COPY.failure.seeDesk
                : null;
      if (title)
        return (
          <SlateCard
            kind={
              v.screen === 'closed' || v.screen === 'paused'
                ? v.screen
                : v.screen === 'locked'
                  ? 'locked'
                  : 'refused'
            }
            title={title}
            note={
              v.screen === 'closed'
                ? opens
                : v.screen === 'locked'
                  ? KIOSK_COPY.findMe.lockedNote
                  : null
            }
            brand={brand}
            dispatch={dispatch}
            panels={panels}
            onAsk={
              v.screen === 'see_desk' &&
              scr.via === 'pass' &&
              state.lastRefusal !== null &&
              state.net.online
                ? controller.askAdmit
                : undefined
            }
          />
        );
    }
    if (scr.s === 'home' && desk)
      return (
        <SlateCard
          kind="offline"
          title={KIOSK_COPY.failure.seeDesk}
          note={
            sameLine(cfg?.help.unstaffedText, KIOSK_COPY.failure.seeDesk)
              ? null
              : cfg?.help.unstaffedText
          }
          brand={brand}
          dispatch={dispatch}
          panels={panels}
        />
      );
    return (
      <Attract
        state={state}
        brand={brand}
        dispatch={dispatch}
        video={el}
        park={park}
        camera={camera}
        nfc={nfc}
        panels={panels}
        checking={scr.s === 'checking' && scr.visible}
        since={scr.s === 'checking' ? scr.since : undefined}
      />
    );
  })();
  return (
    <div
      className="kiosk"
      data-testid="kiosk-root"
      data-screen={scr.s}
      data-panel={(!state.halt || scr.s === 'staff') && panelOpen(state) ? '' : undefined}
      data-dim={dimmed(state) ? 'closed' : undefined}
      style={accent}
      onPointerDown={() => dispatch({ type: 'touch' })}
    >
      <CheckingHandoff
        active={scr.s === 'checking' && scr.visible}
        from=".kstage-check .chk-mark"
        to=".kview"
      />
      <div className="kiosk-shift" style={{ translate: `${drift.x}px ${drift.y}px` }}>
        {body}
      </div>
      {!state.halt ? (
        <GuestPanel
          state={state}
          dispatch={dispatch}
          panels={panels}
          orgName={brand.name}
          profileCustomer={controller.profileCustomer}
        />
      ) : null}
      {scr.s === 'staff' && controller.staff ? (
        <StaffPanel state={state} screen={scr} staff={controller.staff} dispatch={dispatch} />
      ) : null}
      {scr.s === 'approve' ? <ApprovePanel state={state} screen={scr} dispatch={dispatch} /> : null}
      {controller.staff &&
      scr.s !== 'staff' &&
      scr.s !== 'approve' &&
      scr.s !== 'profile' &&
      scr.s !== 'manager' ? (
        <StaffHotspot dispatch={dispatch} />
      ) : null}
      <div
        ref={(p) => {
          park.current = p;
          if (p && !el.parentNode) p.appendChild(el);
        }}
        aria-hidden
        style={{ position: 'fixed', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
      />
      {state.idle.warning && !state.halt ? <IdleWarning state={state} dispatch={dispatch} /> : null}
    </div>
  );
}
