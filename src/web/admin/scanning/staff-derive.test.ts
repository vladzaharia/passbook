import { describe, expect, it } from 'vitest';
import { matchesFilter, presenceOf } from './staff-derive.ts';
import { person } from './staff-test-fixtures.ts';

const NOW = 1_800_000_000_000;

describe('staff derive', () => {
  it('is live when the last scan was within 15 minutes', () => {
    const live = person({ lastScan: { at: NOW - 14 * 60_000, scannerName: 'Door' } });
    const idle = person({ lastScan: { at: NOW - 16 * 60_000, scannerName: 'Door' } });
    expect(presenceOf(live, NOW)).toBe('live');
    expect(presenceOf(idle, NOW)).toBeUndefined();
  });
  it('disabled and locked win over live', () => {
    const scan = { at: NOW, scannerName: 'Door' };
    expect(presenceOf(person({ disabledAt: 1, lastScan: scan }), NOW)).toBe('disabled');
    expect(presenceOf(person({ locked: true, lastScan: scan }), NOW)).toBe('locked');
  });
  it('filters', () => {
    expect(matchesFilter(person(), 'all', NOW)).toBe(true);
    expect(matchesFilter(person({ pinResetRequired: true }), 'action', NOW)).toBe(true);
    expect(matchesFilter(person(), 'none', NOW)).toBe(true);
  });
});
