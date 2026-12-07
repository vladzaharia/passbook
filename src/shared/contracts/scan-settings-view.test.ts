import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { ScreenSettingsQuerySchema, SettingsViewSchema } from './scan-settings-view.ts';

const roundTrips = (schema: z.ZodType, value: unknown) =>
  expect(schema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);

const group = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  source: 'device',
  value: null,
  parentValue: null,
  parentSource: 'default',
  levels: ['org', 'setup', 'session', 'device'],
  ...extra,
});

/** A guest screen inside a session: three galleries, Verdict, Words and Routes as separate groups. */
const deviceView = {
  kind: 'customer',
  level: 'device',
  revision: 3,
  presets: [
    {
      gallery: 'look',
      id: 'auto',
      source: 'setup',
      edited: true,
      auto: {
        resolved: 'validator',
        viewport: { width: 1920, height: 1080 },
        orientation: 'landscape',
      },
    },
    { gallery: 'verdict_style', id: 'v3', source: 'session', edited: false },
    { gallery: 'arrangement', id: 'split', source: 'setup', edited: false },
  ],
  groups: [
    group('verdict', {
      value: { style: 'v3' },
      parentValue: { style: 'v1' },
      parentSource: 'session',
      levels: ['org', 'setup', 'session', 'device', 'template'],
      gate: { key: 'scanning.displayCustom', included: false, includedFrom: 'standard' },
    }),
    group('words', {
      source: 'session',
      value: { in: 'Welcome', out: 'Bye' },
      fields: [
        { key: 'in', source: 'template', value: 'Welcome', template: { name: 'Gym member' } },
        { key: 'out', source: 'device', value: 'Bye' },
        { key: 'value', source: 'session', value: null },
        { key: 'hold', source: 'default', value: null },
      ],
    }),
    group('routes', { source: 'setup', value: [{ to: 'Desk' }] }),
    group('scenes', { source: 'org', value: 'idle', parentValue: 'off' }),
    group('camera', { source: 'default', levels: ['session', 'device'], hidden: 'capability' }),
    group('acceptedCodes', {
      source: 'session',
      value: ['qr'],
      parentValue: ['qr', 'livecode'],
      parentSource: 'org',
      effective: [
        { label: 'Effective', value: 'QR', sources: ['org', 'session'], rule: 'intersect' },
      ],
      warning: { code: 'resolve_fallback', from: 'session' },
    }),
    group('networks', {
      effective: [{ label: 'Effective', value: 'none', sources: ['org', 'session'], rule: 'deny' }],
    }),
  ],
};

const patched = (patch: Record<string, unknown>) =>
  SettingsViewSchema.safeParse({ ...deviceView, ...patch }).success;
const withGroup = (g: Record<string, unknown>) => patched({ groups: [g] });

describe('SettingsViewSchema (strict, server-built)', () => {
  it('round-trips a device view with three galleries and per-row sources', () => {
    roundTrips(SettingsViewSchema, deviceView);
  });

  it('takes an org view with no presets, and a kiosk device view with a Lobby preset', () => {
    roundTrips(SettingsViewSchema, { ...deviceView, level: 'org', presets: [], groups: [] });
    roundTrips(SettingsViewSchema, {
      kind: 'kiosk',
      level: 'device',
      revision: 0,
      presets: [{ gallery: 'look', id: 'museum', source: 'device', edited: false }],
      groups: [],
    });
  });

  it('refuses a template sheet, an unknown source, an extra key and the old plan gate', () => {
    expect(patched({ level: 'template' })).toBe(false);
    expect(patched({ orgId: 'o1' })).toBe(false);
    expect(withGroup(group('verdict', { source: 'staff' }))).toBe(false);
    expect(withGroup(group('verdict', { gate: { plan: 'standard', included: true } }))).toBe(false);
    expect(
      withGroup(group('verdict', { gate: { key: 'nope', included: false, includedFrom: null } })),
    ).toBe(false);
  });

  it('sends only "Not on this device": any other hidden reason is refused', () => {
    expect(withGroup(group('camera', { hidden: 'capability' }))).toBe(true);
    expect(withGroup(group('camera', { hidden: 'platform' }))).toBe(false);
    expect(withGroup(group('buddy', { hidden: 'white_label' }))).toBe(false);
  });

  it('needs every value present: null is the only unset', () => {
    const { value: _v, ...noValue } = group('verdict');
    const { parentValue: _p, ...noParent } = group('verdict');
    expect(withGroup(noValue)).toBe(false);
    expect(withGroup(noParent)).toBe(false);
    expect(withGroup(group('verdict', { value: null }))).toBe(true);
  });

  it('names a template on Template rows only', () => {
    const words = (field: Record<string, unknown>) =>
      withGroup(group('words', { fields: [field] }));
    expect(words({ key: 'in', source: 'template', value: 'Hi' })).toBe(false);
    expect(words({ key: 'in', source: 'org', value: 'Hi', template: { name: 'Gym' } })).toBe(false);
    expect(words({ key: 'in', source: 'template', value: 'Hi', template: { name: 'Gym' } })).toBe(
      true,
    );
  });

  it('takes the deny rule and refuses an effective line without a source', () => {
    const line = (l: Record<string, unknown>) =>
      withGroup(group('networks', { effective: [{ label: 'Effective', value: 'none', ...l }] }));
    expect(line({ sources: ['org'], rule: 'deny' })).toBe(true);
    expect(line({ sources: [], rule: 'deny' })).toBe(false);
    expect(line({ sources: ['org'], rule: 'union' })).toBe(false);
  });

  it('refuses one group twice', () => {
    expect(patched({ groups: [group('verdict'), group('verdict')] })).toBe(false);
  });

  it('holds one preset per gallery, each an id of that gallery for this kind', () => {
    const preset = (p: Record<string, unknown>) => ({ source: 'org', edited: false, ...p });
    const presets = (...list: Record<string, unknown>[]) => patched({ presets: list.map(preset) });
    expect(presets({ gallery: 'look', id: 'greeting' })).toBe(true);
    expect(presets({ gallery: 'look', id: 'greeting' }, { gallery: 'look', id: 'line' })).toBe(
      false,
    );
    expect(presets({ gallery: 'look', id: 'museum' })).toBe(false);
    expect(presets({ gallery: 'verdict_style', id: 'v4' })).toBe(false);
    expect(presets({ gallery: 'arrangement', id: 'validator' })).toBe(false);
  });

  it('lets only Automatic carry a resolution', () => {
    const auto = {
      resolved: 'split',
      viewport: { width: 800, height: 1280 },
      orientation: 'portrait',
    };
    const one = (p: Record<string, unknown>) =>
      patched({ presets: [{ source: 'org', edited: false, auto, ...p }] });
    expect(one({ gallery: 'arrangement', id: 'auto' })).toBe(true);
    expect(one({ gallery: 'arrangement', id: 'split' })).toBe(false);
    expect(one({ gallery: 'verdict_style', id: 'v1' })).toBe(false);
  });

  it('refuses a kiosk preset outside the Lobby ids, an arrangement and a setup sheet', () => {
    const kiosk = (patch: Record<string, unknown>) =>
      SettingsViewSchema.safeParse({
        kind: 'kiosk',
        level: 'device',
        revision: 0,
        presets: [],
        groups: [],
        ...patch,
      }).success;
    const look = (id: string, gallery = 'look') => ({
      gallery,
      id,
      source: 'device',
      edited: false,
    });
    expect(kiosk({ presets: [look('gym_front_door')] })).toBe(true);
    expect(kiosk({ presets: [look('validator')] })).toBe(false);
    expect(kiosk({ presets: [look('front_desk')] })).toBe(false);
    expect(kiosk({ presets: [look('split', 'arrangement')] })).toBe(false);
    expect(kiosk({ level: 'setup' })).toBe(false);
  });
});

describe('ScreenSettingsQuerySchema', () => {
  const q = (extra: Record<string, unknown>) =>
    ScreenSettingsQuerySchema.safeParse({ orgId: 'o1', kind: 'customer', ...extra }).success;

  it('takes each level with exactly its ids', () => {
    expect(q({ level: 'org' })).toBe(true);
    expect(q({ level: 'session', sessionId: 's1' })).toBe(true);
    expect(q({ level: 'setup', deviceId: 'd1' })).toBe(true);
    expect(q({ level: 'device', sessionId: 's1', deviceId: 'd1' })).toBe(true);
  });

  it('refuses a missing or extra id, a template sheet and no level', () => {
    expect(q({})).toBe(false);
    expect(q({ level: 'org', sessionId: 's1' })).toBe(false);
    expect(q({ level: 'session' })).toBe(false);
    expect(q({ level: 'setup', sessionId: 's1', deviceId: 'd1' })).toBe(false);
    expect(q({ level: 'device', deviceId: 'd1' })).toBe(false);
    expect(q({ level: 'template' })).toBe(false);
  });

  it('refuses a kiosk setup sheet: its scanner row is its device level', () => {
    expect(q({ kind: 'kiosk', level: 'setup', deviceId: 'd1' })).toBe(false);
    expect(q({ kind: 'kiosk', level: 'device', sessionId: 's1', deviceId: 'd1' })).toBe(true);
  });
});
