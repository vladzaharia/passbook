import { describe, expect, it } from 'vitest';
import { isKioskDevice } from './kiosk-select.ts';

describe('isKioskDevice', () => {
  it('is true only for a kiosk role', () => {
    expect(isKioskDevice({ scanner: { deviceRole: 'kiosk' } } as never)).toBe(true);
    expect(isKioskDevice({ scanner: { deviceRole: 'scanner' } } as never)).toBe(false);
    expect(isKioskDevice({ scanner: null } as never)).toBe(false);
  });
});
