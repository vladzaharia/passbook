import { useEffect, useState } from 'react';
import {
  type DisplayMessage,
  DisplayMessageSchema,
  DisplayPageHelloSchema,
  parseDisplayMessage,
} from '../../shared/contracts/customer-display-bridge.ts';
import { DEFAULT_TIME_ZONE } from '../../shared/time-zone.ts';
import { toneOfStatus } from './bridge-tone.ts';
import { usePreset } from './marquee/defaults.ts';
import { customerLook, seatSources } from './marquee/display-settings.ts';
import { MarqueeScreen } from './marquee/marquee-screen.tsx';
import { cueNfc, howtoOn, screenModules, sealOf } from './marquee/screen-wiring.tsx';
import { viewExtras, viewTitle } from './marquee/view-props.ts';
import { scanBrandStyle } from './platform/scan-branding.tsx';
import { useScreenCue } from './sound/use-screen-cue.ts';

type NativeStatus = DisplayMessage['status'];
type NativeBranding = NonNullable<DisplayMessage['branding']> | null;
interface CustomerDisplayBridge {
  status: NativeStatus;
  revision: number;
  branding?: NativeBranding;
  sound?: boolean;
  /** Level 2, sent when the page's hello asks for `customerView`. */
  view?: DisplayMessage['view'];
  screenInfo?: DisplayMessage['screenInfo'];
  display?: DisplayMessage['display'];
  timeZone?: DisplayMessage['timeZone'];
  onmessage: ((event: { data: string }) => void) | null;
  /** The shell's hello channel; absent on older shells. */
  hello?: (value: unknown) => void;
}

/** What this page draws, told to the shell: the level-2 customer view. */
export const DISPLAY_PAGE_HELLO = DisplayPageHelloSchema.parse({
  features: ['customerView'],
  level: 2,
});

declare global {
  interface Window {
    PassBookCustomerDisplay?: CustomerDisplayBridge;
  }
}

interface DisplayState {
  status: NativeStatus;
  revision: number;
  branding: NativeBranding;
  sound: boolean;
  view: DisplayMessage['view'];
  screenInfo: DisplayMessage['screenInfo'];
  display: DisplayMessage['display'];
  timeZone: DisplayMessage['timeZone'];
}

const fromMessage = (m: DisplayMessage, current: DisplayState | null): DisplayState => ({
  status: m.status,
  revision: m.revision,
  branding: m.branding === undefined ? (current?.branding ?? null) : m.branding,
  sound: m.sound ?? current?.sound ?? false,
  view: m.view ?? null,
  screenInfo: m.screenInfo === undefined ? current?.screenInfo : m.screenInfo,
  display: m.display === undefined ? current?.display : m.display,
  timeZone: m.timeZone ?? current?.timeZone,
});

export function CustomerDisplayPage() {
  const [display, setDisplay] = useState<DisplayState>({
    status: 'ready',
    revision: 0,
    branding: null,
    sound: false,
    view: null,
    screenInfo: undefined,
    display: undefined,
    timeZone: undefined,
  });
  useEffect(() => {
    const bridge = window.PassBookCustomerDisplay;
    if (!bridge) return;
    const receive = ({ data }: { data: string }) => {
      // Tolerant read: a newer shell's keys are dropped, a message that is not one is ignored.
      const parsed = parseDisplayMessage(data);
      if (parsed.success) setDisplay((current) => fromMessage(parsed.data, current));
    };
    bridge.onmessage = receive;
    const hello = () => {
      try {
        if (typeof bridge.hello === 'function') bridge.hello(DISPLAY_PAGE_HELLO);
      } catch {
        // An older shell has no hello channel; it keeps the status record.
      }
    };
    hello();
    const initial = DisplayMessageSchema.safeParse({
      status: bridge.status,
      revision: bridge.revision,
      branding: bridge.branding ?? null,
      sound: bridge.sound ?? false,
      view: bridge.view,
      screenInfo: bridge.screenInfo,
      display: bridge.display,
      timeZone: bridge.timeZone,
    });
    if (initial.success) setDisplay((current) => fromMessage(initial.data, current));
    return () => {
      if (bridge.onmessage === receive) bridge.onmessage = null;
    };
  }, []);

  useScreenCue(display.status, display.revision, display.sound);
  const brandName = display.branding?.name ?? 'PassBook';
  const logoUrl = display.branding?.logoSha
    ? `/api/v1/scan/branding/logo?v=${display.branding.logoSha}`
    : null;
  const settings = display.display;
  // Without the shell's display settings the page keeps the size's own preset, as it always has.
  const look = settings
    ? customerLook(settings)
    : { preset: undefined, vstyle: undefined, edge: undefined };
  const drawn = usePreset(look.preset, !look.vstyle);
  const view = display.view;
  const zone = display.timeZone ?? DEFAULT_TIME_ZONE;
  return (
    <MarqueeScreen
      preset={drawn}
      vstyle={look.vstyle}
      edge={look.edge}
      {...seatSources(settings, logoUrl)}
      {...viewExtras(view, zone)}
      timeZone={zone}
      tone={toneOfStatus(display.status)}
      replay={display.revision}
      brandName={brandName}
      logoUrl={logoUrl}
      title={viewTitle(view)}
      eyebrow={view?.greet ?? undefined}
      note={view?.band.sub ?? undefined}
      nfc={cueNfc(display.screenInfo, false)}
      modules={screenModules(settings, display.screenInfo, look.edge)}
      brightness={settings?.brightness}
      deviceType="customer"
      roleOverlay
      seal={sealOf(view, display.screenInfo)}
      howto={howtoOn(settings, display.screenInfo)}
      style={scanBrandStyle({ accent: display.branding?.accent ?? null, logo: null })}
    />
  );
}
