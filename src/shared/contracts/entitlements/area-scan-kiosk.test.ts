import { describe, expect, it } from 'vitest';
import { ROW_ICONS } from '../../../generated/plan-icons.ts';
import { CATALOG_V1 } from '../../catalog/v1.ts';
import { PRESET_LABEL } from '../../copy/entitlements.ts';
import { ENTITLEMENT_KEYS, ENTITLEMENT_PRESETS, presetValues } from '../entitlements.ts';
import { isTestWaivable } from './test-waivable.ts';

const KEYS = ['scanning.selfCheckIn', 'scanning.kioskWalkIn'] as const;
const LADDER = {
  'scanning.selfCheckIn': [0, 0, 1, 1, 1, 1, 1, 0, 0],
  'scanning.kioskWalkIn': [0, 0, 0, 1, 1, 1, 1, 0, 0],
};

describe('kiosk scan keys (E15)', () => {
  it('are registered flags with Appendix A values and no staff-device or roaming key', () => {
    for (const key of KEYS) {
      expect(ENTITLEMENT_KEYS).toContain(key);
      expect(
        ENTITLEMENT_PRESETS.map((p) => presetValues(p)[key]),
        key,
      ).toEqual(LADDER[key]);
      expect(isTestWaivable(key), key).toBe(true);
    }
    expect(ENTITLEMENT_KEYS).not.toContain('scanning.staffDevice');
    expect(ENTITLEMENT_KEYS).not.toContain('scanning.roaming');
  });

  it('names Season Pass and Backstage as the first plan that includes each', () => {
    const first = (key: (typeof KEYS)[number]) =>
      ENTITLEMENT_PRESETS.find((p) => presetValues(p)[key] === 1);
    expect(PRESET_LABEL[first('scanning.selfCheckIn') ?? 'trial']).toBe('Season Pass');
    expect(PRESET_LABEL[first('scanning.kioskWalkIn') ?? 'trial']).toBe('Backstage');
  });

  it('has two unlisted pricing rows whose icons exist', () => {
    const rows = CATALOG_V1.rows.filter((r) =>
      ['Self check-in kiosk', 'Kiosk walk-ins and waivers'].includes(r.label),
    );
    expect(rows.map((r) => [r.group, r.listed, r.iconKey])).toEqual([
      ['door', false, 'self-check-in-kiosk'],
      ['door', false, 'kiosk-walk-ins-and-waivers'],
    ]);
    expect(rows.map((r) => ROW_ICONS[r.iconKey])).not.toContain(undefined);
    expect(Object.keys(ROW_ICONS)).toHaveLength(114);
  });
});
