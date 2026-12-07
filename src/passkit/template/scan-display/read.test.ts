import { describe, expect, it } from 'vitest';
import { readScanDisplay, readScanDisplayWith } from './read.ts';

const field = { id: 'f', type: 'field', label: 'Plan', value: 'x' };
const doc = (extra: Record<string, unknown> = {}) => ({
  v: 1,
  header: { chips: [{ id: 'c_plan', text: 'Gold', tone: 'gold' }] },
  panels: [
    { id: 'p1', rows: [field] },
    { id: 'p2', rows: [{ id: 'n', type: 'note', text: 'Hi' }] },
  ],
  ...extra,
});
const keys = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(keys)
    : value && typeof value === 'object'
      ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)])
      : [];

describe('readScanDisplay', () => {
  it('reads a clean document untouched', () => {
    expect(readScanDisplayWith(doc()).outcome).toBe('ok');
  });

  it('an unknown top-level key makes the whole document unreadable', () => {
    expect(readScanDisplayWith(doc({ stray: 1 })).outcome).toBe('unreadable');
  });

  it('an unknown key inside an item drops that item, not just the key', () => {
    const dirty = structuredClone(doc());
    (dirty.header.chips[0] as Record<string, unknown>).stray = 1;
    (dirty.panels[0]?.rows[0] as Record<string, unknown>).stray = 1;
    const out = readScanDisplayWith(dirty);
    expect(out.outcome).toBe('trimmed');
    expect(keys(out.doc)).not.toContain('stray');
    expect(out.doc?.header.chips ?? []).toHaveLength(0);
    expect(out.doc?.panels?.map((p) => p.id)).toEqual(['p2']);
  });

  it('an unreadable photo role becomes manager, never door', () => {
    expect(readScanDisplay(doc({ photo: { minRole: 'wizard' } }))?.photo?.minRole).toBe('manager');
    expect(readScanDisplay(doc({ photo: { minRole: 'desk', stray: 1 } }))?.photo?.minRole).toBe(
      'manager',
    );
  });

  describe('a condition is never edited', () => {
    const bad = { path: 'x', nope: 1 };
    const good = { path: 'status', eq: 'active' };
    const guarded = (when: unknown) =>
      doc({
        panels: [
          {
            id: 'p1',
            rows: [
              { ...field, when },
              { ...field, id: 'g' },
            ],
          },
          { id: 'p2', rows: [field] },
        ],
      });
    it.each([
      ['all', { all: [good, bad] }],
      ['any', { any: [good, bad] }],
      ['not', { not: bad }],
      ['nested', { all: [good, { not: { any: [good, bad] } }] }],
    ])('drops the guarded item when part of %s is unreadable', (_name, when) => {
      const out = readScanDisplay(guarded(when));
      expect(out?.panels?.[0]?.rows.map((r) => r.id)).toEqual(['g']);
      expect(JSON.stringify(out)).not.toContain('"when"');
    });
  });

  it('trims past the pass cap instead of failing the document', () => {
    const rows = Array.from({ length: 80 }, (_, i) => ({ id: `z${i}`, type: 'hologram' }));
    const out = readScanDisplayWith(
      doc({
        panels: [{ id: 'p0', rows: [field] }, ...rows.map((r) => ({ id: `q${r.id}`, rows: [r] }))],
      }),
    );
    expect(out.outcome).toBe('trimmed');
    expect(out.doc).toBeDefined();
  });

  it('drops only a row of an unknown type, keeping the panel and the rest', () => {
    const out = readScanDisplay(
      doc({ panels: [{ id: 'p1', rows: [field, { id: 'z', type: 'hologram' }] }] }),
    );
    expect(out?.panels?.[0]?.rows.map((r) => r.id)).toEqual(['f']);
  });

  it('drops a panel left with no readable row', () => {
    const out = readScanDisplay(
      doc({
        panels: [
          { id: 'p1', rows: [{ id: 'z', type: 'hologram' }] },
          { id: 'p2', rows: [field] },
        ],
      }),
    );
    expect(out?.panels?.map((p) => p.id)).toEqual(['p2']);
  });

  it('drops an item with an unknown icon, tone or preset and keeps the others', () => {
    const out = readScanDisplay(
      doc({
        header: {
          chips: [
            { id: 'a', text: 'A', tone: 'plaid' },
            { id: 'b', text: 'B', tone: 'gold' },
          ],
        },
        panels: [
          {
            id: 'p1',
            rows: [
              { ...field, icon: 'warp' },
              { ...field, id: 'g' },
            ],
          },
          { id: 'p2', preset: { id: 'nope', v: 1 }, rows: [field] },
          { id: 'p3', rows: [field] },
        ],
      }),
    );
    expect(out?.header.chips?.map((c) => c.id)).toEqual(['b']);
    expect(out?.panels?.map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(out?.panels?.[0]?.rows.map((r) => r.id)).toEqual(['g']);
  });

  it('is no document when the core is unreadable', () => {
    expect(readScanDisplayWith({ v: 2, header: {} }).outcome).toBe('unreadable');
    expect(readScanDisplayWith('x').outcome).toBe('unreadable');
    expect(readScanDisplay(undefined)).toBeUndefined();
  });
});
