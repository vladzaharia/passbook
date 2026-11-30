import { describe, expect, it } from 'vitest';
import { diffCatalogDocs } from './diff.ts';

const doc = (): Record<string, any> => ({
  plans: [
    { id: 'starter', monthlyMinor: 1900, name: 'Admit One' },
    { id: 'standard', monthlyMinor: 4900, name: 'Season Pass' },
  ],
  rows: [
    {
      group: 'g',
      label: 'Scans',
      listed: true,
      cells: { starter: { kind: 'count', value: 1, a: 1, b: 2 }, standard: { kind: 'yes' } },
    },
    { group: 'g', label: 'API', listed: true, cells: { starter: { kind: 'no' } } },
  ],
  switches: { autoUp: { on: true, plans: ['starter'] } },
});

describe('diffCatalogDocs', () => {
  it('lists only the cells that changed', () => {
    const after = doc();
    after.plans[0]!.monthlyMinor = 2900;
    after.rows[0]!.cells.starter = { b: 2, a: 1, value: 1, kind: 'count' };
    after.rows[0]!.cells.standard = { kind: 'unlimited' };
    expect(diffCatalogDocs(doc(), after)).toEqual([
      { path: 'plans.starter.monthlyMinor', before: 1900, after: 2900 },
      {
        path: 'rows.g/Scans.cells.standard',
        before: { kind: 'yes' },
        after: { kind: 'unlimited' },
      },
    ]);
  });

  it('ignores a reorder and reports an added row', () => {
    const after = doc();
    after.rows.reverse();
    expect(diffCatalogDocs(doc(), after)).toEqual([]);
    after.rows.push({ group: 'g', label: 'New', listed: false, cells: {} });
    expect(diffCatalogDocs(doc(), after).map((c) => c.path)).toEqual([
      'rows.g/New.group',
      'rows.g/New.label',
      'rows.g/New.listed',
    ]);
  });

  it('treats a plain array as one cell', () => {
    const after = doc();
    after.switches.autoUp.plans = ['starter', 'standard'];
    expect(diffCatalogDocs(doc(), after).map((c) => c.path)).toEqual(['switches.autoUp.plans']);
  });
});
