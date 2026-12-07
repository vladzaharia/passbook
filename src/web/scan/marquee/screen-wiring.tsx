import type { ReactNode } from 'react';
import type { CustomerDisplaySettings } from '../../../shared/contracts/scan-customer-display.ts';
import type { ScreenInfo } from '../../../shared/contracts/scan-screen.ts';
import { customerDisplayDefaults } from '../../../shared/scan-screen-defaults.ts';
import { AcceptedHere } from '../screen-modules/accepted.tsx';
import { Help } from '../screen-modules/help.tsx';
import { HowToScan } from '../screen-modules/howto.tsx';
import { InfoStack } from '../screen-modules/info-stack.tsx';
import { Message } from '../screen-modules/message.tsx';
import type { AcceptedPass } from '../screen-modules/types.ts';
import { Wifi } from '../screen-modules/wifi.tsx';
import type { ReaderEdge } from './idle.ts';

type Info = Pick<ScreenInfo, 'media' | 'passes' | 'more' | 'ways'> & Partial<ScreenInfo>;
type Module = NonNullable<CustomerDisplaySettings['modules']>[number];

const RANK = { start: 0, auto: 1, end: 2 } as const;

const pass = (p: Info['passes'][number]): AcceptedPass => ({
  key: p.key,
  name: p.name,
  style: p.style,
  colors: p.colors,
  art: { logoText: p.art.logoText },
});

/** The modules the org turned on, `start` first and `end` last; the stored order within each. */
function ordered(settings: CustomerDisplaySettings): Module[] {
  const list = settings.modules ?? customerDisplayDefaults().modules ?? [];
  return list
    .filter((m) => m.on)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => RANK[a.m.position] - RANK[b.m.position] || a.i - b.i)
    .map(({ m }) => m);
}

function tile(m: Module, info: Info, edge: ReaderEdge | undefined): ReactNode {
  switch (m.kind) {
    case 'accepted':
      if (info.media.length === 0) return null;
      return (
        <AcceptedHere
          key={m.kind}
          media={info.media}
          passes={m.show === 'art' ? info.passes.map(pass) : []}
          more={m.show === 'art' ? info.more : 0}
          look="inline"
          liveCodeMark={info.liveCodeMark === true}
        />
      );
    case 'howto':
      if (info.ways.length === 0) return null;
      return (
        <HowToScan
          key={m.kind}
          ways={info.ways}
          simple={m.motion === 'simple'}
          {...(edge && edge !== 'none' ? { edge } : {})}
        />
      );
    case 'message':
      return <Message key={m.kind} text={m.text} />;
    case 'wifi':
      return <Wifi key={m.kind} network={m.network} {...(m.key ? { password: m.key } : {})} />;
    case 'help':
      return <Help key={m.kind} />;
    // Hours, event and get-a-pass need data the screen is not sent yet.
    default:
      return null;
  }
}

/**
 * The idle info modules, from the device's customer settings and the door's `ScreenInfo`. Nothing
 * without both, and nothing when no module is on.
 */
export function screenModules(
  settings: CustomerDisplaySettings | undefined,
  info: Info | undefined,
  edge?: ReaderEdge,
): ReactNode {
  if (!settings || !info) return undefined;
  const tiles = ordered(settings).map((m) => tile(m, info, edge));
  return tiles.some((t) => t !== null) ? <InfoStack>{tiles}</InfoStack> : undefined;
}

/** The LiveCode seal: a verified view on a screen whose door shows the mark. */
export const sealOf = (
  view: { liveCode?: boolean | undefined } | null | undefined,
  info: Pick<ScreenInfo, 'liveCodeMark'> | undefined,
): boolean => view?.liveCode === true && info?.liveCodeMark === true;

/** The reader cue says Tap when the door reads NFC; without info, when the device does. */
export const cueNfc = (info: Pick<ScreenInfo, 'ways'> | undefined, device: boolean): boolean =>
  info && info.ways.length > 0 ? info.ways.includes('nfc') : device;

/** The how-to list is among the modules on screen: the reader cue then keeps only its arrow. */
export function howtoOn(
  settings: CustomerDisplaySettings | undefined,
  info: Pick<ScreenInfo, 'ways'> | undefined,
): boolean {
  return (
    !!settings &&
    !!info &&
    info.ways.length > 0 &&
    ordered(settings).some((m) => m.kind === 'howto')
  );
}
