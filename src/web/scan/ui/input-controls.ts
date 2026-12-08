import type { ScreenWay } from '../../../shared/contracts/scan-screen.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { waysOf as sharedWaysOf } from '../../../shared/scan-screen-defaults.ts';
import type { CameraStatus } from '../machine/types.ts';

/** What the bar knows about this device and session; `barControlsOf` decides what shows. */
export interface BarFacts {
  /** The device has a camera. */
  hasCamera: boolean;
  camera: CameraStatus;
  nfc: {
    /** NFC is on for this event or scanner. */
    enabled: boolean;
    /** The device reads NFC: how it reads decides the control. */
    device: 'continuous' | 'sheet' | null;
  };
  reader: { paired: boolean };
  /** Manual entry is allowed. */
  type: boolean;
  /** Another scanner feeds this device's scans (an Operator linked to a Scanner). */
  linked?: boolean;
  /** A Console-started tag write holds the camera and screen: no camera, typing or reader, NFC writes. */
  writing?: boolean;
}

/** The ways a device takes input: the shared list a screen shows, plus whether another scanner feeds it. */
export interface Ways {
  ways: ScreenWay[];
  linked: boolean;
}

/** A paired external reader reads NFC, so it counts as the NFC way; `reader` is a light reader. */
export function waysOf(f: BarFacts): Ways {
  const c = barControlsOf(f);
  return {
    ways: sharedWaysOf({
      camera: c.camera !== null,
      nfc: c.nfc !== null || c.reader,
      reader: false,
      typed: c.type,
    }),
    linked: f.linked === true,
  };
}

export type CameraControl = 'on' | 'off' | 'unavailable';
export type NfcControl = 'toggle' | 'read' | 'write';

export interface BarControls {
  camera: CameraControl | null;
  nfc: NfcControl | null;
  type: boolean;
  reader: boolean;
}

/**
 * A control shows only when it works: no gap, no disabled ghost. The camera shows with the device's
 * camera; a blocked or busy camera shows as unavailable, never hidden.
 */
export function barControlsOf(f: BarFacts): BarControls {
  if (f.writing && f.nfc.device !== null)
    return { camera: null, nfc: 'write', type: false, reader: false };
  const camera: CameraControl | null = !f.hasCamera
    ? null
    : f.camera === 'disabled' || f.camera === 'off'
      ? 'off'
      : f.camera === 'blocked' || f.camera === 'unavailable' || f.camera === 'decoder_failed'
        ? 'unavailable'
        : 'on';
  const nfcOn = f.nfc.enabled && f.nfc.device !== null;
  return {
    camera,
    nfc: nfcOn ? (f.nfc.device === 'sheet' ? 'read' : 'toggle') : null,
    type: f.type,
    reader: f.reader.paired,
  };
}

/** `session.inputs` carries the plan's say on NFC and readers; `false` hides the control, absent allows it. */
export function barFactsOf(
  session: Pick<ScanSession, 'scanner' | 'inputs'>,
  device: {
    hasCamera: boolean;
    camera: CameraStatus;
    readerPaired: boolean;
    nfc: BarFacts['nfc']['device'];
  },
): BarFacts {
  return {
    hasCamera: device.hasCamera,
    camera: device.camera,
    nfc: {
      enabled: nfcEnabled(session, device.nfc),
      device: session.inputs?.nfc === false ? null : device.nfc,
    },
    reader: { paired: device.readerPaired && session.inputs?.externalReaders !== false },
    type: session.scanner?.settings.lookup ?? true,
  };
}

/** An iPhone opens its NFC sheet on its own while a badge tray listens: the device decides, not the event's NFC setting. */
export const autoOpensTag = (device: BarFacts['nfc']['device'], listening: boolean) =>
  listening && device === 'sheet';

/**
 * NFC is on for this event or scanner: set so, or (reader not `barcode`) the device reads NFC itself
 * and the plan allows it. `inputs.nfc` false turns it off whatever the setting.
 */
export function nfcEnabled(
  session: Pick<ScanSession, 'scanner' | 'inputs'>,
  deviceNfc: BarFacts['nfc']['device'] = null,
): boolean {
  if (session.inputs?.nfc === false) return false;
  const settings = session.scanner?.settings;
  if (settings?.reader === 'nfc' || settings?.tags !== undefined) return true;
  return deviceNfc !== null && settings?.reader !== 'barcode';
}
