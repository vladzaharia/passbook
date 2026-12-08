import { describe, expect, it } from 'vitest';
import { ScanDeviceOverridesWriteSchema } from './scanning-device-overrides-write.ts';
import { ScanDeviceOverridesSchema } from './scanning-sessions.ts';

describe('ScanDeviceOverridesWriteSchema', () => {
  it('has the keys of the read schema, less the read-only reader', () => {
    expect(Object.keys(ScanDeviceOverridesWriteSchema.shape).sort()).toEqual(
      Object.keys(ScanDeviceOverridesSchema.shape)
        .filter((k) => k !== 'reader')
        .sort(),
    );
    expect(ScanDeviceOverridesWriteSchema.safeParse({ reader: 'barcode' }).success).toBe(false);
  });

  it('refuses a layout the registry does not know, where a read keeps it', () => {
    const display = { display: { arrangement: 'triple-fold' } };
    expect(ScanDeviceOverridesWriteSchema.safeParse(display).success).toBe(false);
    expect(ScanDeviceOverridesSchema.safeParse(display).success).toBe(true);
  });
});
