import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { offlineModeOf } from '../../../shared/scan-offline.ts';
import { initialState } from '../machine/initial-state.ts';
import { sound } from '../sound/player.ts';
import { loadDevicePrefs } from './device-prefs.ts';

export function initialRuntimeState(
  session: ScanSession,
  scanner: ScanSession['scanner'],
  now: number,
  cameraDisabled: boolean,
) {
  const state = initialState(now);
  state.counts = session.counts;
  state.posture = scanner?.settings.flow === 'choose' ? 'desk' : 'door';
  state.prefs.sound = sound.enabled();
  Object.assign(state.prefs, loadDevicePrefs());
  state.reader.kind =
    scanner?.settings.reader === 'nfc'
      ? 'nfc'
      : scanner?.settings.reader === 'barcode'
        ? 'barcode'
        : 'none';
  state.camera = cameraDisabled ? 'disabled' : 'off';
  state.offline.mode =
    scanner?.mode === 'test' && session.event?.unitAdmission
      ? 'list'
      : scanner
        ? offlineModeOf(scanner.settings)
        : 'stop';
  return state;
}
