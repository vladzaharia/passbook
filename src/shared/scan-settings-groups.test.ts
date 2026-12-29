import { describe, expect, it } from 'vitest';
import { CheckInPolicySchema } from './contracts/check-in.ts';
import { SCREEN_SECTIONS } from './contracts/scan-settings-base.ts';
import { ScreenPresetListSchema } from './contracts/scan-settings-presets.ts';
import { checkPresetReplaces, overlappingPaths } from './contracts/scan-settings-spec.ts';
import {
  ScanningSessionSettingsWriteSchema,
  ScanWorkspaceSchema,
} from './contracts/scanning-sessions.ts';
import {
  arrangementPresets,
  devicePresets,
  groupOfSetting,
  OTHER_KIND,
  presetReplaces,
  staffPresetList,
} from './scan-device-presets.ts';
import { type StaffScreenKind, scanSettingsGroups } from './scan-settings-groups.ts';
import { PRESET_SPECS } from './scan-setup-presets.ts';

const CHECK_IN_LEAVES = Object.keys(CheckInPolicySchema.shape);
const KINDS: StaffScreenKind[] = ['scanner', 'operator'];

describe.each(KINDS)('%s groups', (kind) => {
  const groups = scanSettingsGroups(kind);
  const byKey = new Map(groups.map((g) => [g.key, g]));

  it('has unique keys and no overlapping paths', () => {
    expect(byKey.size).toBe(groups.length);
    expect(overlappingPaths(groups)).toEqual([]);
  });

  it('carries sound and buddy, never scenes', () => {
    expect(byKey.has('sound')).toBe(true);
    expect(byKey.has('buddy')).toBe(true);
    expect(byKey.has('scenes')).toBe(false);
  });

  it('keeps sections in sheet order', () => {
    const order = groups.map((g) => SCREEN_SECTIONS.indexOf(g.section));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('never presets accepted codes or security groups', () => {
    expect(byKey.get('acceptedCodes')?.presetable).toBe(false);
    for (const g of groups) if (g.security) expect(g.presetable).toBe(false);
  });

  it('every device preset and arrangement fills presetable groups only', () => {
    for (const p of [...devicePresets(kind), ...arrangementPresets(kind)])
      expect(checkPresetReplaces(groups, p, 'device')).toEqual([]);
  });

  it('galleries parse', () => {
    for (const gallery of ['look', 'arrangement'] as const) {
      const list = staffPresetList(kind, gallery);
      expect(list.items).toHaveLength(9);
      expect(ScreenPresetListSchema.safeParse(list).success).toBe(true);
    }
  });

  it('keeps offline, hard limit and session-only groups out of every device preset', () => {
    for (const p of devicePresets(kind))
      for (const key of ['offline', 'whenOffline', 'hardLimit', 'admission', 'acceptedCodes'])
        expect(p.replaces).not.toContain(key);
  });
});

describe('presetReplaces', () => {
  it('derives only groups stored at the level, once each', () => {
    for (const spec of Object.values(PRESET_SPECS)) {
      const keys = presetReplaces(spec, 'device');
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).not.toContain('customer');
    }
    expect(presetReplaces(PRESET_SPECS.counter, 'session')).toContain('admission');
    expect(presetReplaces(PRESET_SPECS.capacity, 'session')).toContain('hardLimit');
  });

  it('fails closed on a setting no group owns', () => {
    expect(() => groupOfSetting('nonsense')).toThrow();
    expect(() =>
      presetReplaces(
        { ...PRESET_SPECS.counter, more: { checkIn: { nonsense: 1 } } } as never,
        'session',
      ),
    ).toThrow();
  });

  const workspace = ScanWorkspaceSchema.shape.session.shape.settings.shape;

  it('keeps only the explicit history location outside the device workspace and presets', () => {
    const session = Object.keys(ScanningSessionSettingsWriteSchema.shape);
    expect(session.filter((key) => !Object.hasOwn(workspace, key))).toEqual([
      'profileHistoryZoneId',
    ]);
    expect(() => groupOfSetting('profileHistoryZoneId')).toThrow();
    for (const spec of Object.values(PRESET_SPECS))
      expect(spec.more).not.toHaveProperty('profileHistoryZoneId');
  });

  it("maps every workspace setting key to a group, or to another kind's screen", () => {
    for (const key of Object.keys(workspace)) {
      if (OTHER_KIND.has(key)) continue;
      const leaves = key === 'checkIn' ? CHECK_IN_LEAVES.map((l) => `checkIn.${l}`) : [key];
      for (const path of leaves) expect(groupOfSetting(path), path).toBeTruthy();
    }
  });
});
