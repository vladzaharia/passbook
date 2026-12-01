import { describe, expect, it } from 'vitest';
import { resolveFollows } from './device-follows.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';

const sibling = (id: string, device_role: ScanningDeviceRow['device_role']) =>
  ({
    scanner_id: id,
    device_role,
    revoked_at: null,
    surface: 'auto',
    effective_surface: 'phone',
  }) as ScanningDeviceRow;

describe('resolveFollows', () => {
  it('keeps stored follows for a staff device only', () => {
    expect(resolveFollows({}, 'scan', [], ['a'])).toEqual({ follows: ['a'] });
    expect(resolveFollows({}, 'kiosk', [], ['a'])).toEqual({});
  });

  it('lets a device follow staff siblings, never a kiosk stored as auto', () => {
    const siblings = [sibling('s1', 'scan'), sibling('k1', 'kiosk')];
    expect(resolveFollows({ follows: ['s1'] }, 'scan', siblings)).toEqual({ follows: ['s1'] });
    expect(() => resolveFollows({ follows: ['k1'] }, 'scan', siblings)).toThrow();
  });
});
