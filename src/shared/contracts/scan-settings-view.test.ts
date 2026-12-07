import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CustomerDisplayPreviewSchema,
  GroupKeySchema,
  type GroupSpec,
  SCENES_GROUP,
  ScreenPresetListSchema,
  ScreenPreviewRequestSchema,
  ScreenPreviewSchema,
  ScreenSettingsQuerySchema,
  SettingsViewSchema,
} from './scan-settings-view.ts';

const roundTrips = (schema: z.ZodType, value: unknown) =>
  expect(schema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);

const deviceView = {
  kind: 'customer',
  level: 'device',
  revision: 3,
  preset: {
    id: 'auto',
    source: 'setup',
    edited: true,
    auto: {
      resolved: 'validator',
      viewport: { width: 1920, height: 1080 },
      orientation: 'landscape',
    },
  },
  groups: [
    {
      key: 'verdict',
      source: 'device',
      value: { style: 'v3' },
      parentValue: { style: 'v1' },
      parentSource: 'session',
      levels: ['org', 'session', 'device', 'template'],
      gate: { plan: 'standard', included: true },
    },
    {
      key: 'scenes',
      source: 'org',
      value: 'idle',
      parentValue: 'off',
      parentSource: 'default',
      levels: ['org', 'session', 'device'],
    },
    {
      key: 'camera',
      source: 'default',
      value: null,
      parentValue: null,
      parentSource: 'default',
      levels: ['session', 'device'],
      hidden: 'capability',
    },
    {
      key: 'acceptedCodes',
      source: 'session',
      value: ['qr'],
      parentValue: ['qr', 'livecode'],
      parentSource: 'org',
      levels: ['org', 'session'],
      effective: [
        { label: 'Effective', value: 'QR', sources: ['org', 'session'], rule: 'intersect' },
      ],
      warning: { code: 'resolve_fallback', from: 'session' },
    },
  ],
};

describe('SettingsViewSchema', () => {
  it('round-trips a device view with every optional part', () => {
    roundTrips(SettingsViewSchema, deviceView);
  });
  it('takes an org view with no preset', () => {
    roundTrips(SettingsViewSchema, { ...deviceView, level: 'org', preset: null, groups: [] });
  });
  it('refuses a template-level sheet, an unknown source and extra keys', () => {
    const bad = (patch: Record<string, unknown>) =>
      SettingsViewSchema.safeParse({ ...deviceView, ...patch }).success;
    expect(bad({ level: 'template' })).toBe(false);
    expect(bad({ groups: [{ ...deviceView.groups[0], source: 'staff' }] })).toBe(false);
    expect(bad({ orgId: 'o1' })).toBe(false);
    expect(
      bad({ groups: [{ ...deviceView.groups[0], gate: { plan: 'gold', included: true } }] }),
    ).toBe(false);
  });
});

describe('ScreenSettingsQuerySchema', () => {
  it('reads org, session or device; a device needs its session', () => {
    const q = (extra: Record<string, unknown>) =>
      ScreenSettingsQuerySchema.safeParse({ orgId: 'o1', kind: 'kiosk', ...extra }).success;
    expect(q({})).toBe(true);
    expect(q({ sessionId: 's1' })).toBe(true);
    expect(q({ sessionId: 's1', deviceId: 'd1' })).toBe(true);
    expect(q({ deviceId: 'd1' })).toBe(false);
    expect(q({ kind: 'monitor' })).toBe(false);
  });
});

describe('ScreenPresetListSchema', () => {
  const item = (id: string) => ({ id, kind: 'scanner', replaces: ['flow'], semantics: 'stamped' });
  const ids = ['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1', 'i1'];
  it('round-trips nine presets and refuses eight', () => {
    roundTrips(ScreenPresetListSchema, { kind: 'scanner', items: ids.map(item) });
    expect(
      ScreenPresetListSchema.safeParse({ kind: 'scanner', items: ids.slice(1).map(item) }).success,
    ).toBe(false);
  });
  it('carries ids only, never a label', () => {
    expect(
      ScreenPresetListSchema.safeParse({
        kind: 'scanner',
        items: ids.map((id) => ({ ...item(id), label: 'Door' })),
      }).success,
    ).toBe(false);
  });
});

describe('ScreenPreviewRequestSchema', () => {
  const req = {
    orgId: 'o1',
    at: { sessionId: 's1' },
    draft: { groups: { sound: { mute: true } } },
  };
  it('takes each kind with its own states', () => {
    roundTrips(ScreenPreviewRequestSchema, { ...req, kind: 'scanner', sample: { state: 'ok' } });
    roundTrips(ScreenPreviewRequestSchema, {
      ...req,
      kind: 'customer',
      sample: { state: 'value' },
    });
    roundTrips(ScreenPreviewRequestSchema, { ...req, kind: 'kiosk', sample: { state: 'locked' } });
  });
  it('refuses another kind’s state, live ids in the sample and a bad group key', () => {
    const ok = (v: Record<string, unknown>) =>
      ScreenPreviewRequestSchema.safeParse({ ...req, ...v }).success;
    expect(ok({ kind: 'scanner', sample: { state: 'attract' } })).toBe(false);
    expect(ok({ kind: 'kiosk', sample: { state: 'attract', templateId: 't1' } })).toBe(false);
    expect(
      ok({ kind: 'operator', sample: { state: 'ready' }, draft: { groups: { 'a.b': 1 } } }),
    ).toBe(false);
  });
});

const customerView = {
  v: 1,
  ref: 'r1',
  at: 1,
  where: 'Front door',
  band: { headline: 'Welcome', sub: null },
  greet: 'Priya',
  chips: [],
  panel: null,
  lines: [],
  milestone: null,
  test: false,
  screen: 'ok',
  liveCode: true,
};

describe('ScreenPreviewSchema', () => {
  const marks = ['a'.repeat(64)];
  const resolution = { viewport: { width: 1080, height: 1920 }, orientation: 'portrait' };
  it('round-trips the customer and kiosk branches', () => {
    roundTrips(ScreenPreviewSchema, { kind: 'customer', view: customerView, marks, resolution });
    roundTrips(ScreenPreviewSchema, {
      kind: 'kiosk',
      view: { screen: 'welcome', greet: 'Priya' },
      marks: [],
      resolution: null,
    });
    roundTrips(ScreenPreviewSchema, { kind: 'kiosk', view: null, marks: [], resolution: null });
  });
  it('takes a null staff view on Ready and refuses a customer view without one', () => {
    roundTrips(ScreenPreviewSchema, { kind: 'scanner', view: null, marks: [], resolution: null });
    expect(
      ScreenPreviewSchema.safeParse({ kind: 'customer', view: null, marks, resolution }).success,
    ).toBe(false);
  });
  it('keeps the S1b customer preview shape', () => {
    roundTrips(CustomerDisplayPreviewSchema, { view: customerView, marks });
  });
});

describe('SCENES_GROUP', () => {
  it('is a non-presetable Org, Session and Device group', () => {
    const spec: GroupSpec = SCENES_GROUP;
    expect(spec.presetable).toBe(false);
    expect(spec.levels).toEqual(['org', 'session', 'device']);
    expect(GroupKeySchema.parse(spec.key)).toBe('scenes');
    expect(spec.schema.safeParse('lively').success).toBe(true);
    expect(spec.schema.safeParse('loud').success).toBe(false);
  });
});
