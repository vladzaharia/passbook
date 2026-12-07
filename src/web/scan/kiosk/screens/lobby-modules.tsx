import './lobby-modules.css';
import type { ScreenAcceptedPass, ScreenInfo } from '../../../../shared/contracts/scan-screen.ts';
import { AcceptedHere, type AcceptedHereProps } from '../../screen-modules/accepted.tsx';
import { HowToScan, type HowToScanProps } from '../../screen-modules/howto.tsx';
import { mediaForWays } from '../../screen-modules/media.ts';
import type { AcceptedPass, ScreenWay } from '../../screen-modules/types.ts';

const pass = (p: ScreenAcceptedPass): AcceptedPass => ({
  key: p.key,
  name: p.name,
  style: p.style,
  colors: p.colors,
  art: { logoText: p.art.logoText },
});

/**
 * The device is the authority for what it reads now (How to scan); the server's `screen` for what the door
 * accepts (Accepted here), cut to the forms this device can still read. No `screen` (old server): device only.
 */
export function lobbyScreen(
  screen: (Pick<ScreenInfo, 'media' | 'passes' | 'more'> & Partial<ScreenInfo>) | undefined,
  camera: boolean,
  nfc: boolean,
): {
  media: ReturnType<typeof mediaForWays>;
  passes: AcceptedPass[];
  more: number;
  ways: ScreenWay[];
} {
  const ways: ScreenWay[] = [
    ...(camera ? (['camera'] as const) : []),
    ...(nfc ? (['nfc'] as const) : []),
  ];
  if (!screen) return { media: mediaForWays(ways), passes: [], more: 0, ways };
  const media = screen.media.filter(
    (m) => (m === 'wallet' && ways.length > 0) || (m === 'tag' && nfc) || (m === 'print' && camera),
  );
  return { media, passes: screen.passes.map(pass), more: screen.more, ways };
}

/** Accepted here: beside the finder in landscape (L), under it in portrait (S below 900 px tall, else M). */
export function LobbyAccepted({
  info,
  size,
}: {
  info: ReturnType<typeof lobbyScreen>;
  size: NonNullable<AcceptedHereProps['size']>;
}) {
  if (info.media.length === 0) return null;
  return (
    <div className="kstage-modules" data-testid="kiosk-accepted">
      <AcceptedHere
        media={info.media}
        passes={info.passes}
        more={info.more}
        size={size}
        {...(size === 'S' ? { look: 'inline' as const } : {})}
      />
    </div>
  );
}

/** How to scan, with the arrow toward the reader: it takes the place of the old Camera chip. */
export function LobbyHowTo({
  info,
  edge = 'top',
}: {
  info: ReturnType<typeof lobbyScreen>;
  edge?: HowToScanProps['edge'];
}) {
  if (info.ways.length === 0) return null;
  return (
    <div className="kstage-howto" data-testid="kiosk-howto">
      <HowToScan ways={info.ways} edge={edge} simple />
    </div>
  );
}
