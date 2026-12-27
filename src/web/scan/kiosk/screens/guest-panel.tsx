import { useMemo } from 'react';
import { ProfileCustomer } from '../../profile/profile-customer.tsx';
import { SheetButton } from '../../staff-sheet/sheet-frame.tsx';
import type { KioskApi } from '../api.ts';
import type { KioskState } from '../types.ts';
import { ChooserPanel } from './chooser-panel.tsx';
import { CodePanel } from './code-panel.tsx';
import { HandoffQr } from './handoff-qr.tsx';
import type { Dispatch } from './kiosk-chrome.tsx';
import { LookupPanel } from './lookup-panel.tsx';
import { ManagerPanel } from './manager-panel.tsx';
import { PanelShell } from './panel-shell.tsx';
import type { KioskPanels } from './panels.ts';
import { WalkinPanel } from './walkin-panel.tsx';

/** True while a guest panel stands over the attract screen: Find me, Leaving, the code, or what they found. */
export function panelOpen(state: KioskState): boolean {
  const sc = state.screen;
  if (
    sc.s === 'manager' ||
    sc.s === 'profile' ||
    sc.s === 'lookup' ||
    sc.s === 'code' ||
    sc.s === 'staff' ||
    sc.s === 'approve' ||
    sc.s === 'walkin'
  )
    return true;
  return sc.s === 'view' && isChoice(sc.view);
}

const isChoice = (v: { screen: string; rows?: unknown[] | undefined }) =>
  (v.screen === 'choose' || v.screen === 'partial') && (v.rows?.length ?? 0) > 0;

/** The panel for the screen the core is on, or nothing. */
export function GuestPanel({
  state,
  dispatch,
  panels,
  orgName,
  profileCustomer,
}: {
  state: KioskState;
  dispatch: Dispatch;
  panels: KioskPanels;
  /** The brand the guest sees: what they consent to. */
  orgName?: string;
  profileCustomer?: KioskApi['profileCustomer'] | undefined;
}) {
  const sc = state.screen;
  const api = useMemo(() => (profileCustomer ? { profileCustomer } : null), [profileCustomer]);
  if (sc.s === 'manager')
    return <ManagerPanel screen={sc} epoch={state.epoch} dispatch={dispatch} />;
  if (sc.s === 'profile') {
    const close = () => dispatch({ type: 'done' });
    if (sc.step === 'review' && api)
      return (
        <ProfileCustomer
          key={sc.request.attemptId}
          api={api}
          request={sc.request}
          kiosk
          parentCancels
          onFinish={(result) => dispatch({ type: 'profileFinish', epoch: state.epoch, result })}
        />
      );
    if (sc.step === 'receipt')
      return (
        <PanelShell
          title="Visit receipt"
          testId="kiosk-receipt"
          onBack={close}
          foot={<SheetButton onClick={close}>Done</SheetButton>}
        >
          <p>Review sharing in your PassBook account.</p>
          <HandoffQr url={`${location.origin}/account`} />
        </PanelShell>
      );
    return (
      <PanelShell title="Checking…" testId="kiosk-checking-profile" onBack={close}>
        <span role="status" aria-label="Checking"></span>
      </PanelShell>
    );
  }
  if (sc.s === 'lookup' && panels.lookup)
    return (
      <LookupPanel
        key={`${sc.kind}${sc.direction ?? ''}`}
        screen={sc}
        kinds={state.config?.findMeKinds ?? [sc.kind]}
        dispatch={dispatch}
      />
    );
  if (sc.s === 'code' && panels.code) return <CodePanel screen={sc} dispatch={dispatch} />;
  if (sc.s === 'walkin' && panels.walkin)
    return <WalkinPanel state={state} screen={sc} orgName={orgName ?? ''} dispatch={dispatch} />;
  if (sc.s === 'view' && isChoice(sc.view))
    return <ChooserPanel view={sc.view} picked={sc.picked} dispatch={dispatch} />;
  return null;
}
