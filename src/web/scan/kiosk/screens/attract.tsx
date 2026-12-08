import { DoorOpen, Hash, HelpCircle, Search, UserPlus, WifiOff } from 'lucide-react';
import { type ReactNode, type RefObject, useSyncExternalStore } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import type { CameraStatus } from '../../machine/types.ts';
import { CheckingTicket } from '../../ui/checking/checking-ticket.tsx';
import { useCheckingLabel } from '../../ui/checking/use-checking-label.ts';
import { entriesOf, offlineDesk } from '../reduce.ts';
import type { KioskState } from '../types.ts';
import { Checkpoint } from './checkpoint.tsx';
import { Finder } from './finder.tsx';
import { type Brand, type Dispatch, KioskBrand } from './kiosk-chrome.tsx';
import { KioskPictogram } from './kiosk-pictogram.tsx';
import { LiveCodeIdle } from './live-code-seal.tsx';
import { LobbyAccepted, LobbyHowTo, lobbyScreen } from './lobby-modules.tsx';
import { actionsOf, type KioskPanels } from './panels.ts';
import './kiosk-check.css';

function Action({
  icon,
  label,
  onClick,
  id,
  note,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  id: string;
  /** Shown under the label with the action off: why it cannot be used now. */
  note?: string;
}) {
  return (
    <button
      type="button"
      className="kiosk-action"
      data-action={id}
      disabled={note !== undefined}
      onClick={onClick}
    >
      <span aria-hidden className="kiosk-action-icon">
        {icon}
      </span>
      <span>{label}</span>
      {note ? <small>{note}</small> : null}
    </button>
  );
}

const LANDSCAPE = '(min-aspect-ratio: 1/1)';
const query = () => window.matchMedia?.(LANDSCAPE);
const watch = (cb: () => void) => {
  const m = query();
  m?.addEventListener('change', cb);
  return () => m?.removeEventListener('change', cb);
};
/** Accepted here: L in the panel beside the finder in landscape, S under it in portrait. */
const useModuleSize = (): 'S' | 'L' =>
  useSyncExternalStore(watch, () => query()?.matches ?? false) ? 'L' : 'S';

/** The headline: the welcome line, or the check's own words while a pass is being read. */
function Headline({
  title,
  since,
  offline,
}: {
  title: string;
  since: number | undefined;
  offline: boolean;
}) {
  const now = Date.now();
  const { label, labelShown } = useCheckingLabel(since ?? now, offline, 'customer');
  return <h1>{since !== undefined && labelShown ? label : title}</h1>;
}

const offlineWalkIn = (state: KioskState, panels: KioskPanels): boolean =>
  panels.walkin &&
  offlineDesk(state) &&
  Boolean(state.config?.entries.walkIn && state.config.walkIn);

/** Home: the finder and the buddy, then one button per entry the settings turn on. */
export function Attract({
  state,
  brand,
  dispatch,
  video,
  park,
  camera,
  nfc,
  panels,
  checking,
  since,
}: {
  state: KioskState;
  brand: Brand;
  dispatch: Dispatch;
  video: HTMLVideoElement;
  park: RefObject<HTMLElement | null>;
  camera: CameraStatus;
  /** An NFC input is wired and live: the title says tap. */
  nfc: boolean;
  panels: KioskPanels;
  /** The pass is being read: the buddy searches and the ticket shows. `since` is when the read started. */
  checking: boolean;
  since?: number | undefined;
}) {
  const cfg = state.config;
  const entries = entriesOf(state);
  const act = actionsOf(entries, panels);
  // Walk-in needs the server: offline it stays on the screen, off, and says why.
  const walkOff = offlineWalkIn(state, panels);
  const anyAction = Object.values(act).some(Boolean) || walkOff;
  const kind = cfg?.findMeKinds[0];
  const offline = !state.net.online;
  const info = lobbyScreen(
    cfg?.screen,
    camera !== 'unavailable' &&
      camera !== 'disabled' &&
      camera !== 'blocked' &&
      camera !== 'decoder_failed',
    nfc,
  );
  const size = useModuleSize();
  const accepted = entries.pass && info.media.length > 0;
  return (
    <main
      className="kstage"
      data-testid="kiosk-attract"
      data-kiosk-screen="attract"
      data-checking={checking ? '' : undefined}
      data-actions={anyAction ? '' : undefined}
      data-modules={accepted ? '' : undefined}
    >
      <div className="kstage-top">
        <KioskBrand brand={brand} />
        <LiveCodeIdle on={Boolean(cfg?.screen?.liveCodeMark)} />
        {offline ? (
          <p className="kiosk-chip" role="status" title={KIOSK_COPY.failure.reconnecting}>
            <WifiOff aria-hidden />
            <span className="kiosk-chip-text">{KIOSK_COPY.failure.reconnecting}</span>
          </p>
        ) : null}
      </div>
      <section className="kstage-copy">
        <p className="cstage-eyebrow">{KIOSK_COPY.home.eyebrow}</p>
        <Headline
          title={nfc ? KIOSK_COPY.home.welcomeNfc : KIOSK_COPY.home.welcome}
          since={checking ? since : undefined}
          offline={offline}
        />
      </section>
      {entries.pass ? (
        <div className="kstage-finder" data-howto={info.ways.length > 0 ? '' : undefined}>
          <LobbyHowTo info={info} />
          <div className="kstage-frame">
            <Finder video={video} park={park} status={camera} nfc={nfc} />
            {camera === 'live' ? null : (
              <div className="kiosk-hero" data-testid="kiosk-hero">
                <KioskPictogram name="hold-up" />
              </div>
            )}
            {checking && since !== undefined ? (
              <div className="kstage-check">
                <CheckingTicket
                  since={since}
                  glyph="pass"
                  surface="customer"
                  offline={offline}
                  bare
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {accepted ? (
        <LobbyAccepted info={info} size={size} />
      ) : entries.pass ? (
        <Checkpoint status={checking ? 'checking' : 'ready'} />
      ) : null}
      {anyAction ? (
        <nav className="kstage-actions" data-keep="actions" aria-label={KIOSK_COPY.home.eyebrow}>
          {act.findMe && kind ? (
            <Action
              id="findMe"
              icon={<Search />}
              label={KIOSK_COPY.home.findMe}
              onClick={() => dispatch({ type: 'open', to: 'lookup', kind })}
            />
          ) : null}
          {act.code ? (
            <Action
              id="code"
              icon={<Hash />}
              label={KIOSK_COPY.home.haveCode}
              onClick={() => dispatch({ type: 'open', to: 'code' })}
            />
          ) : null}
          {act.walkIn || walkOff ? (
            <Action
              id="walkIn"
              icon={<UserPlus />}
              label={KIOSK_COPY.home.newHere}
              {...(walkOff ? { note: KIOSK_COPY.failure.offline } : {})}
              onClick={() => dispatch({ type: 'open', to: 'walkin' })}
            />
          ) : null}
          {act.leaving && kind ? (
            <Action
              id="leaving"
              icon={<DoorOpen />}
              label={KIOSK_COPY.home.leaving}
              onClick={() => dispatch({ type: 'open', to: 'lookup', kind, direction: 'out' })}
            />
          ) : null}
          {act.help ? (
            <Action
              id="help"
              icon={<HelpCircle />}
              label={KIOSK_COPY.home.help}
              onClick={() => dispatch({ type: 'open', to: 'help' })}
            />
          ) : null}
        </nav>
      ) : null}
    </main>
  );
}
