import { describe, expect, it } from 'vitest';
import { ScreenPresetsQuerySchema } from '@/shared/contracts/scan-settings-presets.ts';
import { ScreenSettingsQuerySchema } from '@/shared/contracts/scan-settings-view.ts';
import { buildUrl } from '@/web/lib/api.ts';
import { SCREEN_PRESETS_PATH, SCREEN_SETTINGS_PATH, viewQuery } from './api.ts';

const url = (at: Parameters<typeof viewQuery>[0]) => buildUrl(SCREEN_SETTINGS_PATH, viewQuery(at));

describe('the customer sheet reads', () => {
  it.each([
    [
      { level: 'setup', deviceId: 'd1', sessionId: 's1' },
      '/api/v1/screen-settings?kind=customer&level=setup&deviceId=d1',
    ],
    [
      { level: 'device', deviceId: 'd1', sessionId: 's1' },
      '/api/v1/screen-settings?kind=customer&level=device&sessionId=s1&deviceId=d1',
    ],
    [
      { level: 'session', deviceId: 'd1', sessionId: 's1' },
      '/api/v1/screen-settings?kind=customer&level=session&sessionId=s1',
    ],
  ] as const)('builds the %o URL the strict query schema accepts', (at, expected) => {
    expect(url(at)).toBe(expected);
    expect(ScreenSettingsQuerySchema.safeParse(viewQuery(at)).success).toBe(true);
  });

  it('builds the presets URL the strict query schema accepts', () => {
    const query = { kind: 'customer', gallery: 'look' } as const;
    expect(buildUrl(SCREEN_PRESETS_PATH, query)).toBe(
      '/api/v1/screen-presets?kind=customer&gallery=look',
    );
    expect(ScreenPresetsQuerySchema.safeParse(query).success).toBe(true);
  });
});
