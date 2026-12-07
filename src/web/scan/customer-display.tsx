import { useEffect, useState } from 'react';
import { z } from 'zod';
import { DisplayPageHelloSchema } from '../../shared/contracts/customer-display-bridge.ts';
import { toneOfStatus } from './bridge-tone.ts';
import { MarqueeScreen } from './marquee/marquee-screen.tsx';
import { scanBrandStyle } from './platform/scan-branding.tsx';
import { useScreenCue } from './sound/use-screen-cue.ts';

const DisplayStatus = z.enum(['ready', 'checking', 'accepted', 'checkedOut', 'rejected', 'failed']);
const DisplayBranding = z.strictObject({
  name: z.string().trim().min(1).max(120),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  logoSha: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});
const DisplayMessage = z.strictObject({
  status: DisplayStatus,
  revision: z.number().int().nonnegative(),
  branding: DisplayBranding.nullable().optional(),
  /** The station's Sound setting (`ScannerSettings.sound`); absent keeps the last value, off at first. */
  sound: z.boolean().optional(),
});
type NativeStatus = z.infer<typeof DisplayStatus>;
type NativeBranding = z.infer<typeof DisplayBranding> | null;
interface CustomerDisplayBridge {
  status: NativeStatus;
  revision: number;
  branding?: NativeBranding;
  sound?: boolean;
  onmessage: ((event: { data: string }) => void) | null;
  /** The shell's hello channel; absent on older shells. */
  hello?: (value: unknown) => void;
}

/**
 * What this page draws, told to the shell. The page still reads the status record only, so it asks for no
 * `customerView` and speaks level 1; the level-2 view (MQ10a, PR 1399) moves this to `['customerView']` and 2.
 */
export const DISPLAY_PAGE_HELLO = DisplayPageHelloSchema.parse({ features: [], level: 1 });

declare global {
  interface Window {
    PassBookCustomerDisplay?: CustomerDisplayBridge;
  }
}

export function CustomerDisplayPage() {
  const [display, setDisplay] = useState<{
    status: NativeStatus;
    revision: number;
    branding: NativeBranding;
    sound: boolean;
  }>({
    status: 'ready',
    revision: 0,
    branding: null,
    sound: false,
  });
  useEffect(() => {
    const bridge = window.PassBookCustomerDisplay;
    if (!bridge) return;
    const receive = ({ data }: { data: string }) => {
      try {
        const parsed = DisplayMessage.safeParse(JSON.parse(data));
        if (parsed.success)
          setDisplay((current) => ({
            ...parsed.data,
            branding: parsed.data.branding === undefined ? current.branding : parsed.data.branding,
            sound: parsed.data.sound ?? current.sound,
          }));
      } catch {
        // The accessory sends only this small status record.
      }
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
    const initial = DisplayMessage.safeParse({
      status: bridge.status,
      revision: bridge.revision,
      branding: bridge.branding ?? null,
      sound: bridge.sound ?? false,
    });
    if (initial.success)
      setDisplay({
        ...initial.data,
        branding: initial.data.branding ?? null,
        sound: initial.data.sound ?? false,
      });
    return () => {
      if (bridge.onmessage === receive) bridge.onmessage = null;
    };
  }, []);

  useScreenCue(display.status, display.revision, display.sound);
  const brandName = display.branding?.name ?? 'PassBook';
  const logoUrl = display.branding?.logoSha
    ? `/api/v1/scan/branding/logo?v=${display.branding.logoSha}`
    : null;
  return (
    <MarqueeScreen
      tone={toneOfStatus(display.status)}
      replay={display.revision}
      brandName={brandName}
      logoUrl={logoUrl}
      style={scanBrandStyle({ accent: display.branding?.accent ?? null, logo: null })}
    />
  );
}
