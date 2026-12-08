import { describe, expect, it } from 'vitest';
import { SCAN_BECAUSE_COPY } from '../copy/scan-setup.ts';
import { SCAN_BECAUSE, SCAN_HELD_BY } from './scan-settings-because.ts';
import { SettingsGroupViewSchema, SettingsViewSchema } from './scan-settings-view.ts';

const group = (extra: Record<string, unknown> = {}) => ({
  key: 'lookup',
  source: 'session',
  value: true,
  parentValue: true,
  parentSource: 'default',
  levels: ['org', 'session', 'device'],
  ...extra,
});
const view = (groups: unknown[]) => ({
  kind: 'scanner',
  level: 'session',
  revision: 1,
  presets: [],
  groups,
});

describe('settings view: because and heldBy', () => {
  it('parses an older server that sends neither', () => {
    expect(SettingsViewSchema.safeParse(view([group()])).success).toBe(true);
  });

  it('reads auto with a because code, and a held security value', () => {
    const auto = group({ value: 'auto', because: 'device.reported' });
    const held = group({
      key: 'letInAgain',
      value: 'manager',
      because: 'level.stricter',
      heldBy: 'org',
    });
    const parsed = SettingsViewSchema.parse(view([auto, held]));
    expect(parsed.groups[0]).toMatchObject({ value: 'auto', because: 'device.reported' });
    expect(parsed.groups[1]).toMatchObject({ heldBy: 'org' });
  });

  it('carries because and heldBy per row', () => {
    const fields = [
      { key: 'in', source: 'org', value: 'auto', because: 'baseline', heldBy: 'plan' },
    ];
    expect(SettingsGroupViewSchema.safeParse(group({ fields })).success).toBe(true);
  });

  it('refuses an unknown code or level', () => {
    expect(SettingsGroupViewSchema.safeParse(group({ because: 'hunch' })).success).toBe(false);
    expect(SettingsGroupViewSchema.safeParse(group({ heldBy: 'setup' })).success).toBe(false);
  });

  it('holds by org, session, device, template, plan or staff', () => {
    expect([...SCAN_HELD_BY]).toEqual(['org', 'session', 'device', 'template', 'plan', 'staff']);
  });

  it('has terse copy for every because code and none extra', () => {
    expect(Object.keys(SCAN_BECAUSE_COPY).sort()).toEqual([...SCAN_BECAUSE].sort());
    for (const line of Object.values(SCAN_BECAUSE_COPY)) {
      expect(line.length).toBeGreaterThan(0);
      expect(line.length).toBeLessThanOrEqual(60);
    }
  });
});
