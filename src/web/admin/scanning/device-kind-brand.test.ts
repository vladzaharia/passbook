import { describe, expect, it } from 'vitest';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { brandOfDeviceName } from './device-kind-brand.ts';

describe('brandOfDeviceName', () => {
  it('follows the name: Marquee and Lobby carry a brand, other names none', () => {
    expect(brandOfDeviceName('Marquee')?.id).toBe('marquee');
    expect(brandOfDeviceName('Lobby')?.id).toBe('lobby');
    expect(brandOfDeviceName('Kiosk')).toBeUndefined();
    expect(brandOfDeviceName('Staff device')).toBeUndefined();
  });

  it('reads the current copy: the customer screen is Marquee', () => {
    expect(brandOfDeviceName(SCAN_HELP_COPY.kind.customer)?.id).toBe('marquee');
  });
});
