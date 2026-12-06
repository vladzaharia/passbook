import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { CameraStatus } from '../machine/types.ts';

/** What the bar knows about this device and session; `barControlsOf` decides what shows. */
export interface BarFacts {
  /** The device has a camera. */
  hasCamera: boolean;
  camera: CameraStatus;
  nfc: {
    /** The plan includes NFC. */
    plan: boolean;
    /** NFC is on for this event or scanner. */
    enabled: boolean;
    /** The device reads NFC: how it reads decides the control. */
    device: 'continuous' | 'sheet' | null;
  };
  reader: { paired: boolean; plan: boolean };
  /** Manual entry is allowed. */
  type: boolean;
  /** Another scanner feeds this device's scans (an Operator linked to a Scanner). */
  linked?: boolean;
}

/** The ways a device takes input, as the bar shows them. Pure: the contract derives `ways` from this. */
export interface Ways {
  camera: boolean;
  nfc: boolean;
  reader: boolean;
  typed: boolean;
  linked: boolean;
}

export function waysOf(f: BarFacts): Ways {
  const c = barControlsOf(f);
  return {
    camera: c.camera !== null,
    nfc: c.nfc !== null,
    reader: c.reader,
    typed: c.type,
    linked: f.linked === true,
  };
}

export type CameraControl = 'on' | 'off' | 'unavailable';
export type NfcControl = 'toggle' | 'read';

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
  const camera: CameraControl | null = !f.hasCamera
    ? null
    : f.camera === 'disabled' || f.camera === 'off'
      ? 'off'
      : f.camera === 'blocked' || f.camera === 'unavailable' || f.camera === 'decoder_failed'
        ? 'unavailable'
        : 'on';
  const nfcOn = f.nfc.plan && f.nfc.enabled && f.nfc.device !== null;
  return {
    camera,
    nfc: nfcOn ? (f.nfc.device === 'sheet' ? 'read' : 'toggle') : null,
    type: f.type,
    reader: f.reader.paired && f.reader.plan,
  };
}

/**
 * The plan's say on a feature. The session carries no plan flag yet: the server refuses to save a
 * scanner that reads NFC or pairs a reader without the plan, so `nfcEnabled` and a paired reader
 * already imply it. This is the one place to read a real flag from when the session adds one.
 */
export function planAllows(_session: Pick<ScanSession, 'scanner'>, _feature: 'nfc' | 'reader') {
  return true;
}

/** NFC is on for this event or scanner. */
export function nfcEnabled(session: Pick<ScanSession, 'scanner'>): boolean {
  const settings = session.scanner?.settings;
  return settings?.reader === 'nfc' || settings?.tags !== undefined;
}
