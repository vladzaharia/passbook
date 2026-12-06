import type { CustomerDisplaySettings } from './contracts/scan-customer-display.ts';
import { SCREEN_WAYS, type ScreenWay } from './contracts/scan-screen.ts';

/**
 * What a screen may say about how a guest presents a pass, from facts about the device. Pure: the
 * staff client reports `waysOf`, the server derives a kiosk's from its heartbeat with `kioskWaysOf`,
 * and both use the same kind map so one piece of hardware never means two ways.
 */

/** The hardware kinds a device or kiosk reports (`ReportedHardwareSchema.kind`) and the way each gives. */
export const HARDWARE_WAY: Record<string, ScreenWay | null> = {
  camera: 'camera',
  nfc: 'nfc',
  'nfc-reader': 'nfc',
  reader: 'reader',
  wedge: 'reader',
  barcode: 'reader',
  serial: 'reader',
  hid: 'reader',
  usb: 'reader',
  bluetooth: 'reader',
  keyboard: null,
  display: null,
};

/** Ways in `SCREEN_WAYS` order (best first), each once. */
function ordered(has: Record<ScreenWay, boolean>): ScreenWay[] {
  return SCREEN_WAYS.filter((way) => has[way]);
}

/** The input bar's ways, as `waysOf` in `web/scan/ui/input-controls.ts` returns them. `linked` is not a way. */
export interface WayFacts {
  camera: boolean;
  nfc: boolean;
  reader: boolean;
  typed: boolean;
}

export function waysOf(facts: WayFacts): ScreenWay[] {
  return ordered(facts);
}

/** A kiosk has no input bar: its ways come from the last heartbeat and never include typing. */
export interface KioskWayFacts {
  camera?: 'unknown' | 'available' | 'unavailable';
  /** The NFC reader's state, as the heartbeat reports it. */
  nfcReader?: { state: string };
  /** Hardware kinds the kiosk reports, if any. */
  hardware?: readonly { kind: string }[];
}

export function kioskWaysOf(facts: KioskWayFacts): ScreenWay[] {
  const has: Record<ScreenWay, boolean> = {
    camera: false,
    nfc: false,
    reader: false,
    typed: false,
  };
  if (facts.camera === 'available') has.camera = true;
  if (facts.nfcReader?.state === 'ready') has.nfc = true;
  for (const item of facts.hardware ?? []) {
    const way = HARDWARE_WAY[item.kind];
    if (way) has[way] = true;
  }
  return ordered(has);
}

/** What an absent field means: every setting a screen reads, resolved for a preset. */
export type CustomerDisplayDefaults = Required<
  Pick<CustomerDisplaySettings, 'preset' | 'readerEdge' | 'dwell' | 'modules'>
> & { verdict: { style: 'v1' } };

export function customerDisplayDefaults(
  preset: NonNullable<CustomerDisplaySettings['preset']> = 'auto',
): CustomerDisplayDefaults {
  return {
    preset,
    readerEdge: 'auto',
    dwell: { okMs: 4000, seeDeskMs: 8000 },
    modules: [
      { kind: 'accepted', on: true, position: 'auto', show: 'tiles' },
      { kind: 'howto', on: true, position: 'auto', motion: 'full' },
    ],
    verdict: { style: 'v1' },
  };
}
