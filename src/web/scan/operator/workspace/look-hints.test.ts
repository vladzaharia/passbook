import { describe, expect, it } from 'vitest';
import { shortcutsFor } from './help-sheet.tsx';
import { hintsOf } from './hints.ts';

const base = { record: true, rollCall: false, views: 2, walkIn: false, modes: true };
const ids = (f: Parameters<typeof shortcutsFor>[0]) => shortcutsFor(f).map((r) => r.id);

describe('Look up keys in the sheet and the bar', () => {
  it('the sheet drops Mark out and Add a photo; Note only with a person found', () => {
    expect(ids({ ...base, lookUp: true, noteable: true })).toContain('note');
    expect(ids({ ...base, lookUp: true, noteable: true })).not.toContain('out');
    expect(ids({ ...base, lookUp: true, noteable: true })).not.toContain('photo');
    expect(ids({ ...base, lookUp: true, noteable: false })).not.toContain('note');
    expect(ids(base)).toEqual(expect.arrayContaining(['out', 'note', 'photo']));
  });

  it('the bar shows no O in Look up, and N only with a person found', () => {
    const f = {
      zone: 'record' as const,
      searching: false,
      record: true,
      undoable: false,
      views: 1,
    };
    const keys = (x: Partial<Parameters<typeof hintsOf>[0]>) =>
      hintsOf({ ...f, ...x }).map((h) => h.keys);
    expect(keys({ lookUp: true, noteable: true })).toContain('N');
    expect(keys({ lookUp: true, noteable: true })).not.toContain('O');
    expect(keys({ lookUp: true, noteable: false })).not.toContain('N');
    expect(keys({})).toEqual(expect.arrayContaining(['N', 'O']));
  });
});
