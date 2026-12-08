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
import { applyOrgDefaults, chainFor, resolveKey } from './customer-settings-resolve.ts';
import {
  buildCustomerSettingsView,
  customerSettingsHandler,
  kickCustomerScreens,
} from './customer-settings-view.ts';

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
      parentValue: 'split',
      parentSource: 'org',
    });
    expect(group(view, 'readerEdge')).toMatchObject({ value: 'left', source: 'org' });
    expect(group(view, 'sound')).toMatchObject({ value: true, source: 'session' });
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

  it('shows a session Buddy, Scenes, Brightness and Sound with source session', () => {
    const v = buildCustomerSettingsView({
      ...base,
      level: 'session',
      layers: {
        org: { preset: 'split' },
        session: { buddy: true, scenes: 'idle', brightness: 40, sound: true },
      },
    });
    for (const key of ['buddy', 'scenes', 'brightness', 'sound']) {
      expect(group(v, key)).toMatchObject({ source: 'session' });
    }
    expect(group(v, 'brightness')?.value).toBe(40);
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
    const list = customerSettingsHandler.presets(gallery);
    expect(ScreenPresetListSchema.safeParse(list).success).toBe(true);
    for (const item of list.items) expect(checkPresetReplaces(CUSTOMER_GROUPS, item)).toEqual([]);
  });

  it('Automatic replaces nothing', () => {
    const list = customerSettingsHandler.presets('look');
    expect(list.gallery).toBe('look');
    expect(list.items.find((item) => item.id === 'auto')?.replaces).toEqual([]);
  });

  it('no two groups write the same path', () => {
    expect(overlappingPaths(CUSTOMER_GROUPS)).toEqual([]);
  });
});

describe('one resolver for the sheet and the live screen', () => {
  const org = { preset: 'split', readerEdge: 'left', sound: true, appearance: 'light' };
  const own = [
    {},
    { preset: 'frame' },
    { readerEdge: 'top', sound: false },
    { preset: 'desk', appearance: 'dark', readerEdge: 'bottom' },
  ];

  it.each(own)('the sheet of a standalone screen equals what the screen runs on: %j', (setup) => {
    const view = buildCustomerSettingsView({
      ...base,
      level: 'device',
      standalone: true,
      layers: { org, setup },
    });
    const stored = {
      display: {
        customer: Object.fromEntries(
          Object.entries(setup).filter(([k]) => ['preset', 'readerEdge'].includes(k)),
        ),
      },
      ...('sound' in setup ? { sound: setup.sound } : {}),
      ...('appearance' in setup ? { appearance: setup.appearance } : {}),
    };
    const live = applyOrgDefaults(stored as never, setup, org) as unknown as {
      display: { customer: Record<string, unknown> };
      sound?: boolean;
      appearance?: string;
    };
    expect(group(view, 'preset')?.value).toBe(live.display.customer.preset ?? 'auto');
    expect(group(view, 'readerEdge')?.value).toBe(live.display.customer.readerEdge);
    expect(group(view, 'sound')?.value).toBe(live.sound);
    expect(group(view, 'appearance')?.value).toBe(live.appearance);
  });

  it('a session device sheet reads Org, Session, Device and never the scanner row', () => {
    expect(chainFor('device', false)).toEqual(['org', 'session', 'device']);
    expect(chainFor('device', true)).toEqual(['org', 'setup']);
    const view = buildCustomerSettingsView({
      ...base,
      level: 'device',
      layers: { org, setup: { preset: 'frame' }, session: { sound: false } },
    });
    expect(group(view, 'preset')).toMatchObject({ value: 'split', source: 'org' });
    expect(group(view, 'sound')).toMatchObject({ value: false, source: 'session' });
  });

  it('the screen keeps what it sets and takes the org default only for the rest', () => {
    const live = applyOrgDefaults(
      { display: { customer: { preset: 'frame' } } } as never,
      { preset: 'frame' },
      org,
    ) as unknown as { display: { customer: Record<string, unknown> }; sound: boolean };
    expect(live.display.customer).toMatchObject({ preset: 'frame', readerEdge: 'left' });
    expect(live.sound).toBe(true);
  });
});

describe('Buddy follows the look', () => {
  it.each([
    ['line', false, 'preset'],
    ['strip', false, 'preset'],
    ['split', true, 'default'],
    ['auto', true, 'default'],
  ] as const)('on the %s look Buddy defaults to %s', (preset, value, source) => {
    expect(resolveKey('buddy', ['org', 'setup'], { org: { preset } })).toEqual({ value, source });
  });

  it('a level that sets Buddy wins over the look', () => {
    expect(
      resolveKey('buddy', ['org', 'setup'], {
        org: { preset: 'line' },
        setup: { buddy: true },
      }),
    ).toEqual({
      value: true,
      source: 'setup',
    });
  });

  it('session and device layers read Buddy and scenes', () => {
    const { ctx } = ctxOf();
    const raw = JSON.stringify({ display: { customer: { buddy: false, scenes: 'idle' } } });
    expect(deviceLayer(ctx, 'org-1', raw)).toEqual({ buddy: false, scenes: 'idle' });
    expect(sessionLayer(ctx, 'org-1', raw)).toMatchObject({ buddy: false, scenes: 'idle' });
  });
});

describe('kickCustomerScreens', () => {
  it('logs a failed row read with a code and does not throw', async () => {
    const error = vi.fn();
    const ctx = {
      env: {
        DB: {
          prepare: () => {
            throw new Error('db down');
          },
        },
      },
      log: { warn: vi.fn(), error, info: vi.fn() },
    } as unknown as ServiceContext;
    await expect(kickCustomerScreens(ctx, 'org-1')).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'scan.customer_org_kick_failed',
      expect.objectContaining({ code: 'SCAN_CUSTOMER_ORG_KICK_FAILED', errorClass: 'Error' }),
    );
  });
});
