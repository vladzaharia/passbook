import { describe, expect, it } from 'vitest';
import { changeRows } from './change-diff.ts';

describe('changeRows', () => {
  it('names each part once and keeps the adding mark', () => {
    const rows = changeRows([
      { op: 'style', style: 'generic' },
      { op: 'brand', part: 'logo', own: true },
      { op: 'field-add', group: 'secondary', key: 'member' },
      { op: 'field-set', key: 'member', patch: { label: 'Member no.' } },
      { op: 'field-remove', key: 'old' },
      { op: 'stamps-goal', goal: 10 },
    ]);
    expect(rows).toEqual([
      { mark: '+', title: 'Field: member' },
      { mark: '-', title: 'Field: old' },
      { mark: '~', title: 'Look' },
      { mark: '~', title: 'Stamps', note: 'Goal 10' },
    ]);
  });
});
