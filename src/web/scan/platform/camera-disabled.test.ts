import { afterEach, describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { cameraDisabledFor, consoleCameraTurn } from './camera-disabled.ts';
import { clearNativeCapabilities } from './native-capabilities.ts';

afterEach(() => clearNativeCapabilities());

const sessionOf = (
  surface: 'operator' | 'scanner',
  reader: 'none' | 'barcode' | 'nfc',
  nativeBarcode?: boolean,
) => {
  const base = sessionFixture();
  return {
    ...base,
    scanner: base.scanner && { ...base.scanner, settings: { ...base.scanner.settings, reader } },
    workspace: {
      device: { effectiveSurface: surface, capabilities: { nativeBarcode } },
    },
  } as unknown as ScanSession;
};
const disabled = (s: ScanSession) => cameraDisabledFor(s, s.scanner);

describe('cameraDisabledFor', () => {
  it('keeps the camera on an operator surface with no reader', () => {
    expect(disabled(sessionOf('operator', 'none'))).toBe(false);
  });

  it('turns it off on an operator surface with a native barcode reader', () => {
    expect(disabled(sessionOf('operator', 'barcode', true))).toBe(true);
  });

  it('leaves a phone surface as it was', () => {
    expect(disabled(sessionOf('scanner', 'none'))).toBe(false);
    expect(disabled(sessionOf('scanner', 'barcode', true))).toBe(true);
    expect(disabled(sessionOf('scanner', 'barcode', false))).toBe(false);
  });
});

describe('consoleCameraTurn', () => {
  const op = sessionOf('operator', 'none');
  const phone = sessionOf('scanner', 'none');
  it('closes the camera on a switch to the console and opens it on a switch away', () => {
    expect(consoleCameraTurn(phone, op, { started: true, camera: 'live' })).toBe('stop');
    expect(consoleCameraTurn(op, phone, { started: true, camera: 'off' })).toBe('start');
    expect(consoleCameraTurn(op, phone, { started: false, camera: 'off' })).toBeNull();
  });

  it('leaves the camera alone without a switch, or when a reader replaces it', () => {
    expect(consoleCameraTurn(op, op, { started: true, camera: 'off' })).toBeNull();
    expect(consoleCameraTurn(phone, phone, { started: true, camera: 'live' })).toBeNull();
    expect(consoleCameraTurn(phone, op, { started: true, camera: 'disabled' })).toBeNull();
  });
});
