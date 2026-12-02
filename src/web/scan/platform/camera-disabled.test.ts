import { afterEach, describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { cameraDisabledFor, cameraOnTapOnly } from './camera-disabled.ts';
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

describe('cameraOnTapOnly', () => {
  it('holds on the console only', () => {
    expect(cameraOnTapOnly(sessionOf('operator', 'none'))).toBe(true);
    expect(cameraOnTapOnly(sessionOf('scanner', 'none'))).toBe(false);
  });
});
