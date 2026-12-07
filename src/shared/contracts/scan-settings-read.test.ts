import { describe, expect, it } from 'vitest';
import {
  BUDDY_GROUP,
  knownGroups,
  SCENES_GROUP,
  ScreenPresetListReadSchema,
  ScreenPreviewReadSchema,
  SettingsGroupViewReadSchema,
  SettingsViewReadSchema,
} from './scan-settings-view.ts';

const group = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  source: 'device',
  value: 1,
  parentValue: null,
  parentSource: 'default',
  levels: ['org', 'device'],
  ...extra,
});

const view = (extra: Record<string, unknown> = {}) => ({
  kind: 'customer',
  level: 'device',
  revision: 1,
  presets: [],
  groups: [],
  ...extra,
});

describe('SettingsViewReadSchema (tolerant, client)', () => {
  it('reads values a newer Worker adds as unknown instead of failing the sheet', () => {
    const read = SettingsGroupViewReadSchema.parse(
      group('verdict', {
        source: 'staff',
        parentSource: 'vendor',
        levels: ['org', 'tenant', 'device'],
        hidden: 'platform',
        gate: { key: 'scanning.hologram', included: false, includedFrom: null },
        warning: { code: 'resolve_stale', from: 'session' },
        effective: [
          { label: 'Effective', value: 'QR', sources: ['org', 'cloud'], rule: 'union' },
          { label: 'broken' },
        ],
        fields: [
          { key: 'in', source: 'template', value: 'Hi', template: { name: 'Gym' } },
          { key: 'bad key', source: 'org', value: 1 },
          { key: 'out', source: 'kiosk_override', value: 'Bye', extra: true },
        ],
        future: 'ignored',
      }),
    );
    expect(read.source).toBe('unknown');
    expect(read.parentSource).toBe('unknown');
    expect(read.levels).toEqual(['org', 'device']);
    expect(read.hidden).toBe('capability');
    expect(read.gate).toBeUndefined();
    expect(read.warning).toEqual({ code: 'unknown', from: 'session' });
    expect(read.effective).toEqual([
      { label: 'Effective', value: 'QR', sources: ['org', 'unknown'], rule: 'unknown' },
    ]);
    expect(read.fields?.map((f) => [f.key, f.source])).toEqual([
      ['in', 'template'],
      ['out', 'unknown'],
    ]);
    expect(read).not.toHaveProperty('future');
  });

  it('drops a group it cannot read and keeps the rest', () => {
    const read = SettingsViewReadSchema.parse(
      view({ groups: [group('verdict'), { key: 'a.b' }, 'nonsense', group('words')] }),
    );
    expect(read.groups.map((g) => g.key)).toEqual(['verdict', 'words']);
  });

  it('drops presets of unknown ids or galleries, with no count rule', () => {
    const preset = (gallery: string, id: string) => ({ gallery, id, source: 'org', edited: false });
    const read = SettingsViewReadSchema.parse(
      view({
        presets: [
          preset('look', 'validator'),
          preset('look', 'hologram'),
          preset('backdrop', 'night'),
          preset('verdict_style', 'v4'),
          preset('arrangement', 'split'),
          preset('verdict_style', 'v9'),
        ],
      }),
    );
    expect(read.presets.map((p) => p.id)).toEqual(['validator', 'split', 'v9']);
  });

  it('still refuses what it cannot place: an unknown kind or a template sheet', () => {
    expect(SettingsViewReadSchema.safeParse(view({ kind: 'monitor' })).success).toBe(false);
    expect(SettingsViewReadSchema.safeParse(view({ level: 'template' })).success).toBe(false);
  });

  it('keeps only groups the client has a spec for', () => {
    const groups = [{ key: 'buddy' }, { key: 'scenes' }, { key: 'hologram' }];
    expect(knownGroups(groups, [BUDDY_GROUP, SCENES_GROUP]).map((g) => g.key)).toEqual([
      'buddy',
      'scenes',
    ]);
  });
});

describe('ScreenPresetListReadSchema', () => {
  const item = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    kind: 'kiosk',
    gallery: 'look',
    replaces: ['words'],
    semantics: 'stamped',
    ...extra,
  });

  it('drops unknown ids and other galleries’ tiles, and takes any count', () => {
    const read = ScreenPresetListReadSchema.parse({
      kind: 'kiosk',
      gallery: 'look',
      items: [
        item('museum'),
        item('airport'),
        item('clinic', { kind: 'customer' }),
        item('club', { semantics: 'synced', replaces: ['words', 'bad key'] }),
      ],
    });
    expect(read.items.map((i) => i.id)).toEqual(['museum', 'club']);
    expect(read.items[1]).toMatchObject({ semantics: 'unknown', replaces: ['words'] });
  });
});

describe('ScreenPreviewReadSchema', () => {
  it('reads an unreadable staff or kiosk view as null and drops bad marks', () => {
    const marks = ['a'.repeat(64), 'short'];
    const staff = ScreenPreviewReadSchema.parse({
      kind: 'scanner',
      view: { outcome: 'from-the-future' },
      marks,
      resolution: { viewport: { width: 0, height: 0 }, orientation: 'sideways' },
    });
    expect(staff).toMatchObject({ view: null, marks: ['a'.repeat(64)], resolution: null });
    const kiosk = ScreenPreviewReadSchema.parse({
      kind: 'kiosk',
      view: { screen: 'teleport' },
      marks: [],
      resolution: null,
    });
    expect(kiosk.view).toBeNull();
  });
});
