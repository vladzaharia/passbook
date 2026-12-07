import { describe, expect, it } from 'vitest';
import { SCREEN_SECTIONS } from './contracts/scan-settings-base.ts';
import { ScreenPresetListSchema } from './contracts/scan-settings-presets.ts';
import { checkPresetReplaces, overlappingPaths } from './contracts/scan-settings-spec.ts';
import {
  arrangementPresets,
  devicePresets,
  presetReplaces,
  staffPresetList,
} from './scan-device-presets.ts';
import { type StaffScreenKind, scanSettingsGroups } from './scan-settings-groups.ts';
import { PRESET_SPECS } from './scan-setup-presets.ts';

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
      expect(checkPresetReplaces(groups, p)).toEqual([]);
  });

  it('galleries parse', () => {
    for (const gallery of ['look', 'arrangement'] as const) {
      const list = staffPresetList(kind, gallery);
      expect(list.items).toHaveLength(9);
      expect(ScreenPresetListSchema.safeParse(list).success).toBe(true);
    }
  });

  it('accepts stored values', () => {
    const value: Record<string, unknown> = {
      flow: 'choose',
      reader: 'barcode',
      direction: 'both',
      showPhoto: true,
    };
    for (const [key, v] of Object.entries(value)) {
      const g = byKey.get(key);
      if (g?.schema) expect(g.schema.safeParse(v).success, key).toBe(true);
    }
  });
});

describe('presetReplaces', () => {
  it('derives groups from the spec and skips customer', () => {
    for (const spec of Object.values(PRESET_SPECS)) {
      const keys = presetReplaces(spec);
      expect(keys).not.toContain('customer');
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
