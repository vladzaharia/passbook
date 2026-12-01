import { describe, expect, it } from 'vitest';
import { ROW_ICONS } from '@/generated/plan-icons.ts';
import { ENTITLEMENT_KEYS } from '@/shared/contracts/entitlements.ts';
import { FEATURE_GROUPS } from '@/web/admin/orgs/features/values.ts';
import { GROUP_AREA, KEY_ICON, rowIconFor } from './row-icons.ts';

describe('row icons', () => {
  it('maps every key to an icon that exists', () => {
    for (const [key, icon] of Object.entries(KEY_ICON)) {
      expect(ENTITLEMENT_KEYS as readonly string[], key).toContain(key);
      expect(ROW_ICONS[icon as string], `${key} -> ${icon}`).toBeDefined();
    }
  });

  it('maps every area to a known group and icon', () => {
    const titles = FEATURE_GROUPS.map((g) => g.title);
    for (const [title, icon] of Object.entries(GROUP_AREA)) {
      expect(titles, title).toContain(title);
      expect(ROW_ICONS[icon], icon).toBeDefined();
    }
  });

  it('falls back to the area, then to nothing', () => {
    expect(rowIconFor('api.keys', 'API')).toBe('api-keys');
    expect(rowIconFor('api.ipAllow', 'Scanning')).toBe('restrict-a-key-to-ip-addresses');
    expect(rowIconFor('brand.new', 'Scanning')).toBe('area-door');
    expect(rowIconFor('brand.new', 'Nope')).toBeUndefined();
    expect(rowIconFor('brand.new')).toBeUndefined();
  });
});
