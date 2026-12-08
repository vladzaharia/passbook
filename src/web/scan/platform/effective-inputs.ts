import { nfcExternalOf } from '../../../shared/contracts/nfc-reader.ts';
import { inputSwitchOf, type ScanInputKey } from '../../../shared/contracts/scan-inputs.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { RawRead } from '../input/types.ts';

/** Which inputs are on for this device: `false` is a switch set off, by a setting or by the plan. */
export type EffectiveInputs = Record<ScanInputKey, boolean>;

/**
 * Until the server resolves `session.inputs` itself (I2), the client reads the device's own switches
 * and the plan's facts. Hardware is not judged here: an input the device lacks never delivers a read,
 * and a kiosk reader pin or a role rule stays in `readerMayRead` and the shell.
 */
export function effectiveInputs(
  session: Pick<ScanSession, 'inputs' | 'workspace'>,
  scanner: ScanSession['scanner'],
): EffectiveInputs {
  const settings = scanner?.settings.inputs;
  const facts = session.inputs;
  const on = (key: ScanInputKey, fact: boolean | undefined) =>
    inputSwitchOf(settings, key) !== 'off' && fact !== false;
  return {
    camera: on('camera', facts?.camera),
    barcode: on('barcode', facts?.barcode),
    nfc: on('nfc', facts?.nfc),
    nfcExternal:
      nfcExternalOf(settings, session.workspace?.device.nfcReader) !== 'off' &&
      facts?.externalReaders !== false,
    typed: on('typed', facts?.typed),
  };
}

/** What the shell is told: the three inputs it owns, as `auto` or `off`. */
export const shellInputsOf = (inputs: EffectiveInputs) => ({
  barcode: inputs.barcode ? ('auto' as const) : ('off' as const),
  nfc: inputs.nfc ? ('auto' as const) : ('off' as const),
  nfcExternal: inputs.nfcExternal ? ('auto' as const) : ('off' as const),
});

/**
 * The input a read came from. Camera and manual (lookup, typed) reads are `null`: the camera's own gate is
 * `cameraDisabledFor`, and a person's pick or typing is never refused here.
 */
export function inputOf(read: RawRead): 'barcode' | 'nfc' | 'nfcExternal' | null {
  if (read.method === 'wedge') return 'barcode';
  if (read.method !== 'nfc') return null;
  return read.tag?.source === 'reader' || read.tag?.source === 'keyboard' ? 'nfcExternal' : 'nfc';
}

export const readAllowed = (inputs: EffectiveInputs, read: RawRead): boolean => {
  const input = inputOf(read);
  return input === null || inputs[input];
};
