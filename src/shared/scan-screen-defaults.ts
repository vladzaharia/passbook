import type { NfcReaderStatus } from './contracts/nfc-reader.ts';
import type { CustomerDisplaySettings } from './contracts/scan-customer-display.ts';
import type { ReportedHardware } from './contracts/scan-hardware.ts';
import { SCREEN_WAYS, type ScreenWay } from './contracts/scan-screen.ts';
import { BRIGHTNESS_DEFAULTS, type BrightnessSettings } from './contracts/screen-brightness.ts';

/**
 * What a screen may say about how a guest presents a pass, from facts about the device. Pure: the
 * staff client reports `waysOf`, the server derives a kiosk's from its heartbeat with `kioskWaysOf`,
 * and both use the same kind map so one piece of hardware never means two ways.
 */

/**
 * The hardware kinds a device or kiosk reports (`ReportedHardwareSchema.kind`) and the way each
 * gives. An external reader that a device or kiosk has paired reads NFC, so it gives `nfc`;
 * `reader` is the light or line reader (a barcode scanner), never a guess from usb or bluetooth.
 */
export const HARDWARE_WAY: Record<ReportedHardware['kind'], ScreenWay | null> = {
  camera: 'camera',
  nfc: 'nfc',
  'nfc-reader': 'nfc',
  barcode: 'reader',
  keyboard: null,
  usb: null,
  hid: null,
  serial: null,
  bluetooth: null,
  display: null,
};

/** Ways in `SCREEN_WAYS` order (best first), each once. */
function ordered(has: Record<ScreenWay, boolean>): ScreenWay[] {
  return SCREEN_WAYS.filter((way) => has[way]);
}

/** The ways of a staff device: what its input bar shows, an NFC reader paired to it counting as NFC. */
export function waysOf(facts: Record<ScreenWay, boolean>): ScreenWay[] {
  return ordered(facts);
}

/** A kiosk has no input bar: its ways come from the last heartbeat and never include typing. */
export interface KioskWayFacts {
  camera?: 'unknown' | 'available' | 'unavailable';
  /** The NFC reader's state, as the heartbeat reports it. */
  nfcReader?: { state: NfcReaderStatus['state'] };
  /** Hardware kinds the kiosk reports, if any. */
  hardware?: readonly Pick<ReportedHardware, 'kind'>[];
}

/**
 * `readerInUse` is the kiosk's own setting for using its NFC reader (`nfcReader.use`). NFC is a
 * way only when it is on and the reader is ready or reads as a keyboard; the camera comes from
 * its own status, never from the hardware list.
 */
export function kioskWaysOf(facts: KioskWayFacts, readerInUse: boolean): ScreenWay[] {
  const has: Record<ScreenWay, boolean> = {
    camera: facts.camera === 'available',
    nfc:
      readerInUse && (facts.nfcReader?.state === 'ready' || facts.nfcReader?.state === 'keyboard'),
    reader: false,
    typed: false,
  };
  for (const item of facts.hardware ?? []) {
    const way = HARDWARE_WAY[item.kind];
    if (way === 'reader') has.reader = true;
    if (way === 'nfc' && readerInUse) has.nfc = true;
  }
  return ordered(has);
}

/** What an absent field means: every setting a screen reads, resolved for a preset. */
export type CustomerDisplayDefaults = Required<
  Pick<CustomerDisplaySettings, 'preset' | 'readerEdge' | 'dwell' | 'modules'>
> & {
  verdict: { style: 'v1' };
  brightness: Required<BrightnessSettings>;
};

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
    brightness: { ...BRIGHTNESS_DEFAULTS, sleep: [] },
  };
}
