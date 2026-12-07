import { describe, expect, it } from 'vitest';
import { VERDICT_STYLES } from './scan-customer-display.ts';
import { KioskPresetIdSchema } from './scan-kiosk.ts';
import {
  GALLERY_IDS,
  galleryHasAuto,
  galleryIds,
  SCREEN_KINDS,
  ScreenPresetIdSchema,
  ScreenPresetListSchema,
  ScreenPresetsQuerySchema,
  VERDICT_STYLE_GALLERY,
} from './scan-settings-view.ts';

type Kind = (typeof SCREEN_KINDS)[number];

const list = (kind: Kind, gallery: string, ids: readonly string[], extra = {}) => ({
  kind,
  gallery,
  items: ids.map((id) => ({
    id,
    kind,
    gallery,
    replaces: ['words'],
    semantics: 'stamped',
    ...extra,
  })),
});
const ok = (value: unknown) => ScreenPresetListSchema.safeParse(value).success;

describe('galleries', () => {
  it('gives Lobby the kiosk ids in order and no arrangement', () => {
    expect(galleryIds('kiosk', 'look')).toEqual(KioskPresetIdSchema.options);
    expect(galleryIds('kiosk', 'arrangement')).toBeUndefined();
  });

  it('cuts V4 from the verdict style gallery: eight styles', () => {
    expect(VERDICT_STYLE_GALLERY).not.toContain('v4' as never);
    expect(VERDICT_STYLE_GALLERY).toEqual([...VERDICT_STYLES]);
    expect(VERDICT_STYLE_GALLERY).toHaveLength(8);
    expect(galleryIds('scanner', 'verdict_style')).toBeUndefined();
  });

  it('resolves Automatic in arrangements and the guest look only', () => {
    expect(galleryHasAuto('scanner', 'arrangement')).toBe(true);
    expect(galleryHasAuto('customer', 'look')).toBe(true);
    expect(galleryHasAuto('kiosk', 'look')).toBe(false);
    expect(galleryHasAuto('customer', 'verdict_style')).toBe(false);
  });

  it('holds well-formed, distinct ids in every gallery', () => {
    for (const kind of SCREEN_KINDS)
      for (const ids of Object.values(GALLERY_IDS[kind])) {
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) expect(ScreenPresetIdSchema.safeParse(id).success).toBe(true);
      }
  });
});

describe('ScreenPresetsQuerySchema', () => {
  it('refuses a gallery the kind does not have', () => {
    const q = (kind: string, gallery: string) =>
      ScreenPresetsQuerySchema.safeParse({ kind, gallery }).success;
    expect(q('customer', 'verdict_style')).toBe(true);
    expect(q('kiosk', 'arrangement')).toBe(false);
    expect(q('operator', 'verdict_style')).toBe(false);
  });
});

describe('ScreenPresetListSchema (strict, server-built)', () => {
  const kiosk = KioskPresetIdSchema.options;

  it('takes the kiosk ids in their fixed order only', () => {
    expect(ok(list('kiosk', 'look', kiosk))).toBe(true);
    expect(ok(list('kiosk', 'look', [...kiosk].reverse()))).toBe(false);
    expect(ok(list('kiosk', 'look', kiosk.slice(1)))).toBe(false);
    expect(ok(list('kiosk', 'look', [...kiosk.slice(1), 'airport']))).toBe(false);
  });

  it('takes other galleries in any order, each id once', () => {
    const looks = GALLERY_IDS.scanner.look ?? [];
    expect(ok(list('scanner', 'look', [...looks].reverse()))).toBe(true);
    expect(ok(list('scanner', 'look', [...looks.slice(1), looks[1] ?? '']))).toBe(false);
    expect(ok(list('customer', 'verdict_style', VERDICT_STYLE_GALLERY))).toBe(true);
    expect(ok(list('customer', 'verdict_style', VERDICT_STYLES))).toBe(false);
  });

  it('refuses a gallery the kind lacks and another gallery’s tile', () => {
    expect(ok(list('kiosk', 'arrangement', ['auto']))).toBe(false);
    const mixed = list('customer', 'verdict_style', VERDICT_STYLE_GALLERY);
    mixed.items[0] = { ...mixed.items[0], gallery: 'look' } as (typeof mixed.items)[number];
    expect(ok(mixed)).toBe(false);
  });

  it('carries ids only, never a label', () => {
    expect(ok(list('kiosk', 'look', kiosk, { label: 'Museum' }))).toBe(false);
  });
});
