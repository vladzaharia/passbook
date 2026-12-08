import { Monitor } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanLiveRow } from '../../../shared/contracts/scan-setups.ts';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { isCustomerRole, typeOf } from '../../../shared/scan-roles.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import { Button } from '../../ui/button.tsx';
import { ScanOrgLogo, scanBrandLogoUrl, scanBrandStyle } from '../platform/scan-branding.tsx';
import type { ScreenTone } from '../result/screen-look.ts';
import './live-screen.css';
import type { ScanApi } from '../api/scan-api.ts';
import { MonitorHardware } from '../hardware/hardware-control.tsx';
import { usePreset } from '../marquee/defaults.ts';
import { customerLook, seatSources } from '../marquee/display-settings.ts';
import { holdMs } from '../marquee/holds.ts';
import { MarqueeScreen } from '../marquee/marquee-screen.tsx';
import { resolvedPreset } from '../marquee/resolved-preset.ts';
import { cueNfc, howtoOn, screenModules, sealOf } from '../marquee/screen-wiring.tsx';
import { StaffEntry } from '../marquee/staff-entry.tsx';
import { viewExtras, viewTitle } from '../marquee/view-props.ts';
import { getNativeCapabilities } from '../platform/native-capabilities.ts';
import { useNotices } from '../ui/use-notices.tsx';
import { BuddyShownContext } from './customer-buddy.tsx';
import {
  DRAFT_HOLD_MS,
  reviewAmount,
  settledDrafts,
  shownDraft,
  withoutReplacedReady,
} from './customer-draft.ts';
import { useMonitorBeat } from './monitor-beat.ts';
import { MonitorBoard } from './monitor-board.tsx';
import { useLeaving } from './use-leaving.ts';
import { useLiveFeed } from './use-live-feed.ts';

function stageTone(row: ScanLiveRow | undefined): ScreenTone {
  if (!row) return 'ready';
  switch (row.kind) {
    case 'ok':
      return row.direction === 'out' ? 'checkedOut' : 'accepted';
    case 'ready':
      return 'review';
    case 'undo':
      return 'undone';
    case 'heads_up':
      return 'attention';
    case 'refused':
      return 'rejected';
  }
}

const SETUP_HOLD_MS = 900;
/** Hooks run for every monitor; without an API there is nothing to call and the buttons never show. */
const SETUP_SHOW_MS = 12_000;

export function LiveScreen({
  session,
  refetch,
  heartbeat,
  api,
}: {
  session: ScanSession;
  refetch: () => Promise<void>;
  /** The screen's 30 s heartbeat; absent in a gallery or a test. */
  heartbeat?: () => Promise<unknown>;
  /** Staff sign-in on a Marquee screen; without it there is no staff entry. */
  api?: ScanApi;
}) {
  const [paused, setPaused] = useState(false);
  const [staffOpen, setStaffOpen] = useState(false);
  const { rows, places, drafts, welcome, connected, now, setNow } = useLiveFeed(
    session,
    refetch,
    heartbeat,
  );
  const [replay, setReplay] = useState(0);
  const [setup, setSetup] = useState(false);
  const [setupFocused, setSetupFocused] = useState(false);
  const refresh = useRef<HTMLButtonElement>(null);
  const lastRow = useRef<string | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const customer = isCustomerRole(session.scanner?.deviceRole);
  const display = session.scanner?.settings.display?.customer;
  const look = customerLook(display);
  const drawn = usePreset(look.preset, !look.vstyle);
  const beat = useMonitorBeat(rows);
  const wasUp = useRef(false);
  if (connected) wasUp.current = true;
  const notices = useNotices(
    session,
    { online: connected, card: null, block: null, overlay: null },
    false,
  );

  const branding = session.branding ?? null;
  const logoUrl = scanBrandLogoUrl(branding, session);
  const orgName = session.scanner?.orgName ?? '';
  const recent = (customer ? withoutReplacedReady(rows) : rows).filter(
    (row) => now - row.at < (customer ? holdMs(row.kind, display) : 15 * 60_000),
  );
  const latest = recent[0];
  const draft = customer ? shownDraft(settledDrafts(drafts, rows), latest, now) : null;
  const held = useLeaving(draft?.view);
  const shown = held.value;
  const view = shown ?? latest?.customer ?? null;
  const draftAt = draft?.at;
  useEffect(() => {
    if (draftAt === undefined) return;
    const expiry = window.setTimeout(
      () => setNow(Date.now()),
      draftAt + DRAFT_HOLD_MS - Date.now() + 1,
    );
    return () => window.clearTimeout(expiry);
  }, [draftAt, setNow]);
  const latestId = latest?.id;
  const latestAt = latest?.at;
  const latestKind = latest?.kind;
  useEffect(() => {
    if (!customer || latestId === undefined || latestAt === undefined || latestKind === undefined)
      return;
    const delay = Math.max(0, latestAt + holdMs(latestKind, display) - Date.now()) + 1;
    const expiry = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(expiry);
  }, [customer, display, latestId, latestAt, latestKind, setNow]);
  useEffect(() => {
    const id = latestId ?? null;
    if (lastRow.current === id) return;
    lastRow.current = id;
    setReplay((n) => n + 1);
  }, [latestId]);
  useEffect(() => {
    if (!setup || setupFocused) return;
    const timer = setTimeout(() => setSetup(false), SETUP_SHOW_MS);
    return () => clearTimeout(timer);
  }, [setup, setupFocused]);
  useEffect(() => {
    if (setup) refresh.current?.focus();
  }, [setup]);
  useEffect(() => () => clearTimeout(hold.current), []);
  useEffect(() => {
    if (!customer) return;
    resolvedPreset.set(drawn);
    return () => resolvedPreset.set(null);
  }, [customer, drawn]);

  const zone = session.scanner?.timeZone ?? DEFAULT_TIME_ZONE;
  if (customer)
    return (
      <BuddyShownContext.Provider value={look.buddy}>
        <MarqueeScreen
          preset={drawn}
          vstyle={look.vstyle}
          edge={look.edge}
          words={look.words}
          {...seatSources(display)}
          {...viewExtras(view, zone)}
          timeZone={zone}
          tone={!connected && wasUp.current ? 'offline' : shown ? 'review' : stageTone(latest)}
          replay={replay}
          readId={latestId}
          brandName={orgName || 'PassBook'}
          logoUrl={logoUrl}
          title={view ? viewTitle(view) : latest ? latest.label : (welcome ?? undefined)}
          draft={shown ? reviewAmount(shown) : undefined}
          leaving={held.leaving}
          eyebrow={view?.greet ?? undefined}
          note={view?.band.sub ?? (connected ? undefined : CUSTOMER_COPY.reconnecting)}
          paused={paused}
          brightness={display?.brightness}
          deviceType={session.scanner?.type ?? typeOf(session.scanner?.deviceRole, undefined)}
          staffOpen={staffOpen}
          nfc={cueNfc(session.screenInfo, getNativeCapabilities()?.nfc?.available === true)}
          modules={screenModules(display, session.screenInfo, look.edge)}
          seal={sealOf(view, session.screenInfo)}
          howto={howtoOn(display, session.screenInfo)}
          staff={
            api ? (
              <StaffEntry
                session={session}
                api={api}
                paused={paused}
                online={connected}
                onPauseToggle={() => setPaused((p) => !p)}
                onOpenChange={setStaffOpen}
              />
            ) : undefined
          }
          style={scanBrandStyle(branding)}
        />
      </BuddyShownContext.Provider>
    );
  return (
    <main
      className="scan-live-page min-h-dvh bg-surface text-fg"
      style={scanBrandStyle(branding)}
      data-testid="scan-live"
      data-view="monitor"
    >
      <h1 className="sr-only">{session.scanner?.name ?? 'Monitor'}</h1>
      <header className="scan-live-header">
        {/* Setup is staff only: hold the name for a second, or press Enter on it. */}
        <button
          type="button"
          className="scan-live-brand"
          aria-label={`${[session.scanner?.name, orgName].filter(Boolean).join(' ')} setup options`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            hold.current = setTimeout(() => setSetup(true), SETUP_HOLD_MS);
          }}
          onPointerUp={() => clearTimeout(hold.current)}
          onPointerLeave={() => clearTimeout(hold.current)}
          onPointerCancel={() => clearTimeout(hold.current)}
          onClick={(event) => {
            if (event.detail === 0) setSetup(true);
          }}
        >
          <span className="scan-live-brand-icon" data-has-logo={logoUrl ? '' : undefined}>
            <ScanOrgLogo
              className="scan-live-logo"
              src={logoUrl}
              name={orgName}
              fallback={<Monitor size={22} aria-hidden />}
            />
          </span>
          <span className="scan-live-brand-text">
            <span className="scan-live-name">{session.scanner?.name}</span>{' '}
            <span className="scan-live-org">{orgName}</span>
          </span>
        </button>
        {setup ? (
          <Button
            ref={refresh}
            variant="outline"
            onFocus={() => setSetupFocused(true)}
            onBlur={() => setSetupFocused(false)}
            onClick={() => void refetch()}
          >
            Refresh setup
          </Button>
        ) : null}
        <span role="status" className="sr-only">
          {setup ? 'Setup options shown' : ''}
        </span>
        {notices.chip}
        <MonitorHardware online={connected} />
        <span role="status" className="scan-live-status" data-connected={connected}>
          {connected ? 'Live' : SCAN_COPY.public.offlineLine}
        </span>
      </header>
      <MonitorBoard
        rows={recent}
        places={places}
        now={now}
        timeZone={session.scanner?.timeZone}
        beat={beat}
      />
      {notices.layer}
    </main>
  );
}
