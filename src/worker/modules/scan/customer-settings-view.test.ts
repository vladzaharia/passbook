import { describe, expect, it, vi } from 'vitest';
import {
  checkPresetReplaces,
  overlappingPaths,
  ScreenPresetListSchema,
  type SettingsView,
} from '../../../shared/contracts/scan-settings-view.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { CUSTOMER_GROUPS } from './customer-settings-groups.ts';
import { deviceLayer, sessionLayer, setupLayer } from './customer-settings-layers.ts';
import { buildCustomerSettingsView, customerSettingsHandler } from './customer-settings-view.ts';

const gate = { key: 'scanning.display', included: true, includedFrom: 'standard' } as const;
const base = { revision: 1, gate, whiteLabel: false, killed: false } as const;
const group = (view: SettingsView, key: string) => view.groups.find((g) => g.key === key);

function ctxOf() {
  const warn = vi.fn();
  return { ctx: { log: { warn } } as unknown as ServiceContext, warn };
}

describe('customer settings view precedence', () => {
  const layers = {
    org: { preset: 'split', readerEdge: 'left', sound: false, appearance: 'light' },
    setup: { preset: 'frame', appearance: 'system' },
    session: { sound: true, greet: false },
    device: { preset: 'desk', appearance: 'dark' },
  };
  const view = buildCustomerSettingsView({ ...base, level: 'device', layers });

  it('resolves Org, Setup, Session, Device per field and labels each source', () => {
    expect(group(view, 'preset')).toMatchObject({
      value: 'desk',
      source: 'device',
      parentValue: 'frame',
      parentSource: 'setup',
    });
    expect(group(view, 'readerEdge')).toMatchObject({ value: 'left', source: 'org' });
    expect(group(view, 'sound')).toMatchObject({
      value: true,
      source: 'session',
      parentValue: true,
      parentSource: 'session',
    });
    expect(group(view, 'appearance')).toMatchObject({ value: 'dark', source: 'device' });
    expect(group(view, 'greet')).toMatchObject({ value: false, source: 'session' });
    expect(group(view, 'dwell')).toMatchObject({ value: null, source: 'default' });
  });

  it('puts the look preset in the presets of a device sheet only', () => {
    expect(view.presets).toEqual([
      { gallery: 'look', id: 'desk', source: 'device', edited: false },
    ]);
    expect(buildCustomerSettingsView({ ...base, level: 'org', layers }).presets).toEqual([]);
  });

  it('reads only the levels at or above the sheet', () => {
    const org = buildCustomerSettingsView({ ...base, level: 'org', layers });
    expect(group(org, 'preset')).toMatchObject({
      value: 'split',
      source: 'org',
      parentSource: 'default',
    });
    const session = buildCustomerSettingsView({ ...base, level: 'session', layers });
    expect(group(session, 'preset')).toMatchObject({ value: 'split', source: 'org' });
    expect(group(session, 'sound')).toMatchObject({ value: true, source: 'session' });
  });
});

describe('customer settings view fail-closed and scenes', () => {
  it('an unreadable org value reads stricter: Buddy off, no scenes row', () => {
    const view = buildCustomerSettingsView({
      ...base,
      level: 'org',
      layers: { org: { buddy: false, scenes: 'off', sound: false } },
    });
    expect(group(view, 'buddy')).toMatchObject({ value: false, source: 'org' });
    expect(group(view, 'scenes')).toBeUndefined();
  });

  it('scenes follow effectiveScenes: lively with Buddy on, off while killed', () => {
    const layers = { org: { scenes: 'lively' } };
    expect(
      group(buildCustomerSettingsView({ ...base, level: 'org', layers }), 'scenes'),
    ).toMatchObject({ value: 'lively', source: 'org' });
    expect(
      group(buildCustomerSettingsView({ ...base, level: 'org', layers, killed: true }), 'scenes'),
    ).toMatchObject({ value: 'off', source: 'org' });
  });

  it('white-label sends no Buddy row and no scenes row', () => {
    const view = buildCustomerSettingsView({
      ...base,
      level: 'device',
      whiteLabel: true,
      layers: { org: { scenes: 'lively', buddy: true } },
    });
    expect(group(view, 'buddy')).toBeUndefined();
    expect(group(view, 'scenes')).toBeUndefined();
    expect(group(view, 'preset')).toBeDefined();
  });

  it('a session that cannot be read closes the screen', () => {
    const { ctx, warn } = ctxOf();
    expect(sessionLayer(ctx, 'org-1', '{nope')).toEqual({
      sound: false,
      greet: false,
      showDraft: false,
    });
    expect(warn).toHaveBeenCalled();
  });

  it('a device or setup document that cannot be read is silent and stricter', () => {
    const { ctx, warn } = ctxOf();
    expect(deviceLayer(ctx, 'org-1', '[1]')).toEqual({ sound: false });
    expect(setupLayer(ctx, 'org-1', 'nope')).toEqual({ sound: false });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('reads display fields, sound and appearance from a device document', () => {
    const { ctx } = ctxOf();
    const raw = JSON.stringify({
      display: { customer: { preset: 'strip', readerEdge: 'top' } },
      appearance: 'dark',
    });
    expect(deviceLayer(ctx, 'org-1', raw)).toEqual({
      preset: 'strip',
      readerEdge: 'top',
      appearance: 'dark',
    });
  });
});

describe('customer presets', () => {
  it.each(['look', 'verdict_style', 'arrangement'] as const)('lists the %s gallery', (gallery) => {
    const list = customerSettingsHandler.presets('customer', gallery);
    expect(ScreenPresetListSchema.safeParse(list).success).toBe(true);
    for (const item of list.items) expect(checkPresetReplaces(CUSTOMER_GROUPS, item)).toEqual([]);
  });

  it('defaults to the look gallery, and Automatic replaces nothing', () => {
    const list = customerSettingsHandler.presets('customer');
    expect(list.gallery).toBe('look');
    expect(list.items.find((item) => item.id === 'auto')?.replaces).toEqual([]);
  });

  it('no two groups write the same path', () => {
    expect(overlappingPaths(CUSTOMER_GROUPS)).toEqual([]);
  });
});
