import { ArrowUp, DoorOpen, Hash, HelpCircle, Search, UserPlus, WifiOff } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { SCAN_HANDHELD_COPY } from '../../../../shared/copy/scan-handheld.ts';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { CustomerBuddy } from '../../live/customer-buddy.tsx';
import type { CameraStatus } from '../../machine/types.ts';
import { entriesOf } from '../reduce.ts';
import type { KioskState } from '../types.ts';
import { Finder } from './finder.tsx';
import { type Brand, type Dispatch, KioskBrand } from './kiosk-chrome.tsx';
import { actionsOf, type KioskPanels } from './panels.ts';

function Action({
  icon,
  label,
  onClick,
  id,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  id: string;
}) {
  return (
    <button type="button" className="kiosk-action" data-action={id} onClick={onClick}>
      <span aria-hidden className="kiosk-action-icon">
        {icon}
      </span>
      <span>{label}</span>
    </button>
  );
}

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
  /** The pass is being read: the buddy searches. */
  checking: boolean;
}) {
  const cfg = state.config;
  const entries = entriesOf(state);
  const act = actionsOf(entries, panels);
  const anyAction = Object.values(act).some(Boolean);
  const kind = cfg?.findMeKinds[0];
  const offline = !state.net.online;
  return (
    <main
      className="kstage"
      data-testid="kiosk-attract"
      data-kiosk-screen="attract"
      data-checking={checking ? '' : undefined}
      data-actions={anyAction ? '' : undefined}
    >
      <div className="kstage-top">
        <KioskBrand brand={brand} />
        {offline ? (
          <p className="kiosk-chip" role="status">
            <WifiOff aria-hidden />
            {KIOSK_COPY.failure.reconnecting}
          </p>
        ) : null}
      </div>
      <section className="kstage-copy">
        <p className="cstage-eyebrow">{KIOSK_COPY.home.eyebrow}</p>
        <h1>
          {checking
            ? KIOSK_COPY.pass.checking
            : nfc
              ? KIOSK_COPY.home.welcomeNfc
              : KIOSK_COPY.home.welcome}
        </h1>
      </section>
      {entries.pass ? (
        <div className="kstage-finder">
          <div className="kstage-frame">
            {nfc ? null : (
              <span aria-hidden className="kiosk-lens">
                <ArrowUp />
                {SCAN_HANDHELD_COPY.queue.method.camera}
              </span>
            )}
            <Finder video={video} park={park} status={camera} nfc={nfc} />
            <div aria-hidden className="kstage-buddy">
              <CustomerBuddy
                className="cstage-buddy-art"
                status={checking ? 'checking' : 'ready'}
                replay={0}
              />
            </div>
          </div>
        </div>
      ) : null}
      {anyAction ? (
        <nav className="kstage-actions" aria-label={KIOSK_COPY.home.eyebrow}>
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
          {act.walkIn ? (
            <Action
              id="walkIn"
              icon={<UserPlus />}
              label={KIOSK_COPY.home.newHere}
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
