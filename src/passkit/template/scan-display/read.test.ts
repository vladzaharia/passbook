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

  it('strips unknown keys at every depth and keeps the items', () => {
    const dirty = doc({ stray: 1 });
    (dirty.header.chips[0] as Record<string, unknown>).stray = 1;
    (dirty.panels[0] as Record<string, unknown>).stray = 1;
    (dirty.panels[0]?.rows[0] as Record<string, unknown>).stray = 1;
    const out = readScanDisplayWith(dirty);
    expect(out.outcome).toBe('trimmed');
    expect(keys(out.doc)).not.toContain('stray');
    expect(out.doc?.panels).toHaveLength(2);
    expect(out.doc?.header.chips?.[0]?.text).toBe('Gold');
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
