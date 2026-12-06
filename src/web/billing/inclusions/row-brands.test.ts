import { describe, expect, it } from 'vitest';
import { ENTITLEMENT_KEYS } from '@/shared/contracts/entitlements.ts';
import { brandOfRow } from './row-brands.ts';

describe('row brands', () => {
  it('maps only entitlement keys that exist', () => {
    const keys = ['passes.rolling', 'brand.liveCode', 'print', 'scanning.display'];
    for (const key of keys) {
      expect(ENTITLEMENT_KEYS as readonly string[], key).toContain(key);
      expect(brandOfRow(key), key).toBeDefined();
    }
    expect(brandOfRow('passes.rolling')?.id).toBe('livecode');
    expect(brandOfRow('print')?.id).toBe('passprint');
    expect(brandOfRow('scanning.display')?.id).toBe('marquee');
  });

  it('maps the nfc options: basic is Tag, secure is TrueTag, off none', () => {
    expect(ENTITLEMENT_KEYS as readonly string[]).toContain('nfc');
    expect(brandOfRow('nfc', 'basic')?.id).toBe('tag');
    expect(brandOfRow('nfc', 'secure')?.id).toBe('truetag');
    expect(brandOfRow('nfc', 'off')).toBeUndefined();
    expect(brandOfRow('nfc')).toBeUndefined();
  });

  it('leaves other rows to their row icon, Lobby included until the copy says Lobby', () => {
    expect(brandOfRow('api.keys')).toBeUndefined();
    expect(brandOfRow('scanning.selfCheckIn')).toBeUndefined();
  });
});
