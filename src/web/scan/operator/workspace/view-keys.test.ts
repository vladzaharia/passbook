import { describe, expect, it } from 'vitest';
import { shortcutsFor } from './help-sheet.tsx';
import { hintsOf } from './hints.ts';

describe('list-switch keys', () => {
  it('read the same on the sheet and the status bar', () => {
    for (const views of [2, 3]) {
      const sheet = shortcutsFor({ record: false, rollCall: false, views, walkIn: false }).find(
        (row) => row.id === 'views',
      );
      const bar = hintsOf({
        zone: 'record',
        searching: false,
        record: false,
        undoable: false,
        views,
      }).find((h) => h.label === 'Lists');
      expect(sheet?.keys).toEqual([bar?.keys]);
      expect(bar?.keys).toBe(`⌥1-${views}`);
    }
  });
});

describe('the sheet keeps its shape', () => {
  it('dims what does nothing here instead of hiding it', () => {
    const rows = shortcutsFor({ record: false, rollCall: false, views: 1, walkIn: false });
    expect(rows.find((r) => r.id === 'primary')?.dim).toBe(true);
    expect(rows.find((r) => r.id === 'search')?.dim).toBe(false);
    expect(rows.some((r) => r.id === 'walk-in')).toBe(false);
    const open = shortcutsFor({ record: true, rollCall: false, views: 2, walkIn: false });
    expect(open.find((r) => r.id === 'primary')?.dim).toBe(false);
    expect(open.find((r) => r.id === 'safe')?.dim).toBe(true);
  });
});
