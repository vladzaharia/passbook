import { DoorOpen, Hash, HelpCircle, Search, UserPlus } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { CustomerBuddy } from '../../live/customer-buddy.tsx';
import type { CameraStatus } from '../../machine/types.ts';
import { entriesOf } from '../reduce.ts';
import type { KioskState } from '../types.ts';
import { Finder } from './finder.tsx';
import { type Brand, type Dispatch, KioskBrand } from './kiosk-chrome.tsx';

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
  /** The pass is being read: the buddy searches. */
  checking: boolean;
}) {
  const cfg = state.config;
  const entries = entriesOf(state);
  const kind = cfg?.findMeKinds[0];
  const offline = !state.net.online;
  return (
    <main
      className="kstage"
      data-testid="kiosk-attract"
      data-kiosk-screen="attract"
      data-checking={checking ? '' : undefined}
    >
      <KioskBrand brand={brand} />
      <section className="kstage-copy">
        <p className="cstage-eyebrow">{KIOSK_COPY.home.eyebrow}</p>
        <h1>
          {checking
            ? KIOSK_COPY.pass.checking
            : nfc
              ? KIOSK_COPY.home.welcomeNfc
              : KIOSK_COPY.home.welcome}
        </h1>
        {offline ? (
          <p className="kiosk-chip" role="status">
            {KIOSK_COPY.failure.reconnecting}
          </p>
        ) : null}
      </section>
      {entries.pass ? (
        <div className="kstage-finder">
          <Finder video={video} park={park} status={camera} nfc={nfc} />
          <div aria-hidden className="kstage-buddy">
            <CustomerBuddy
              className="cstage-buddy-art"
              status={checking ? 'checking' : 'ready'}
              replay={0}
            />
          </div>
        </div>
      ) : null}
      <nav className="kstage-actions" aria-label={KIOSK_COPY.home.eyebrow}>
        {entries.findMe && kind ? (
          <Action
            id="findMe"
            icon={<Search />}
            label={KIOSK_COPY.home.findMe}
            onClick={() => dispatch({ type: 'open', to: 'lookup', kind })}
          />
        ) : null}
        {entries.code ? (
          <Action
            id="code"
            icon={<Hash />}
            label={KIOSK_COPY.home.haveCode}
            onClick={() => dispatch({ type: 'open', to: 'code' })}
          />
        ) : null}
        {entries.walkIn ? (
          <Action
            id="walkIn"
            icon={<UserPlus />}
            label={KIOSK_COPY.home.newHere}
            onClick={() => dispatch({ type: 'open', to: 'walkin' })}
          />
        ) : null}
        {entries.leaving && kind ? (
          <Action
            id="leaving"
            icon={<DoorOpen />}
            label={KIOSK_COPY.home.leaving}
            onClick={() => dispatch({ type: 'open', to: 'lookup', kind, direction: 'out' })}
          />
        ) : null}
        <Action
          id="help"
          icon={<HelpCircle />}
          label={KIOSK_COPY.home.help}
          onClick={() => dispatch({ type: 'open', to: 'help' })}
        />
      </nav>
    </main>
  );
}
