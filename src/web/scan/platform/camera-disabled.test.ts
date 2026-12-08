import { afterEach, describe, expect, it } from 'vitest';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { sessionFixture } from '../boot/session.test-support.ts';
import { cameraDisabledFor } from './camera-disabled.ts';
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
  it('keeps the camera on beside every reader and surface', () => {
    expect(disabled(sessionOf('operator', 'none'))).toBe(false);
    expect(disabled(sessionOf('operator', 'barcode', true))).toBe(false);
    expect(disabled(sessionOf('scanner', 'barcode', true))).toBe(false);
    expect(disabled(sessionOf('scanner', 'nfc'))).toBe(false);
  });

  it('turns it off only by the camera input, then by the person', () => {
    const s = sessionOf('scanner', 'none');
    const off = {
      ...s,
      scanner: s.scanner && {
        ...s.scanner,
        settings: { ...s.scanner.settings, inputs: { camera: 'off' } },
      },
    } as ScanSession;
    expect(disabled(off)).toBe(true);
    expect(disabled({ ...s, inputs: { camera: false } })).toBe(true);
    expect(
      disabled({ ...s, staff: { ...(s.staff as object), cameraDefault: 'off' } } as ScanSession),
    ).toBe(true);
  });
});
