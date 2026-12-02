import { describe, expect, it } from 'vitest';
import { KioskDeviceSettingsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { KioskPresetListSchema } from '../../../shared/contracts/scan-kiosk-admin.ts';
import { KIOSK_PRESETS } from './presets.ts';

describe('kiosk presets', () => {
  it('lists the nine, each once, in the response shape', () => {
    expect(KioskPresetListSchema.parse({ items: KIOSK_PRESETS }).items).toHaveLength(9);
    expect(new Set(KIOSK_PRESETS.map((p) => p.id)).size).toBe(9);
    expect(new Set(KIOSK_PRESETS.map((p) => p.label)).size).toBe(9);
  });

  it.each(KIOSK_PRESETS.map((p) => [p.id, p] as const))(
    '%s becomes valid settings once the walk-in pick is made',
    (_id, p) => {
      const walkIn = p.settings.walkIn
        ? { ...p.settings.walkIn, templateId: 'tpl-1', agreementIds: [] }
        : null;
      const parsed = KioskDeviceSettingsSchema.safeParse({
        ...p.settings,
        walkIn,
        presetId: p.id,
      });
      expect(parsed.error?.issues).toBeUndefined();
      expect(p.settings.entries.walkIn).toBe(walkIn !== null);
      expect(p.settings.network.cidrs).toEqual([]);
    },
  );
});
