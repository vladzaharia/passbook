import { describe, expect, it } from 'vitest';
import { SCAN_OCCUPANCY_COPY, SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { ACCESS_WAIVABLE } from '../scan/access.ts';
import { sayVerdicts } from './staff-kit-practice-verdicts.ts';

describe('what the scanner will say', () => {
  const heads = (tone: 'yellow' | 'red' | 'grey', modules: Parameters<typeof sayVerdicts>[1]) =>
    sayVerdicts(tone, modules, 'Pass').map((v) => v.words.head);

  it('lists a heading once', () => {
    for (const tone of ['yellow', 'red', 'grey'] as const) {
      const h = heads(tone, ['ins_outs', 'capacity', 'approval', 'tags', 'printed', 'visitors']);
      expect(new Set(h).size).toBe(h.length);
    }
    expect(heads('yellow', ['ins_outs']).filter((h) => h === 'Already in')).toHaveLength(1);
  });

  it('lists only verdicts the session can produce', () => {
    expect(heads('yellow', []).join()).not.toMatch(/full|manager/i);
    expect(heads('yellow', ['capacity']).some((h) => /full/i.test(h))).toBe(true);
    expect(heads('red', []).join()).not.toContain('Live pass');
    expect(heads('grey', []).length).toBeGreaterThan(0);
  });

  const ALL_MODULES = [
    'ins_outs',
    'capacity',
    'approval',
    'tags',
    'badges',
    'printed',
    'visitors',
    'wrong_door',
    'counter',
    'pickup',
    'offline',
  ] as Parameters<typeof sayVerdicts>[1];

  it('prints only strings from the copy constants, with no placeholder left', () => {
    for (const offline of ['stop', 'decide', 'list'] as const)
      for (const tone of ['yellow', 'red', 'grey'] as const)
        for (const v of sayVerdicts(tone, ALL_MODULES, 'Pass', offline)) {
          const k = (v.ref as { reason: string }).reason;
          expect(k in SCAN_REASON_COPY || k in SCAN_OCCUPANCY_COPY).toBe(true);
          expect(`${v.words.head}${v.words.sub}`).not.toMatch(/[{}]/);
        }
  });

  it('follows the door for offline verdicts', () => {
    const all = (offline: 'stop' | 'decide' | 'list') =>
      (['yellow', 'red', 'grey'] as const)
        .flatMap((t) => sayVerdicts(t, ALL_MODULES, 'Pass', offline))
        .map((v) => (v.ref as { reason: string }).reason);
    expect(all('stop')).not.toContain('saved_offline');
    expect(all('stop')).not.toContain('offline_decide');
    expect(all('decide')).toContain('offline_decide');
    expect(all('decide')).not.toContain('saved_offline');
    expect(all('list')).toContain('saved_offline');
    expect(all('list')).not.toContain('offline_decide');
  });

  it('knows which red verdicts a manager can let in from the access rules', () => {
    const red = sayVerdicts('red', ALL_MODULES, 'Pass').map(
      (v) => (v.ref as { reason: string }).reason,
    );
    expect(red.some((k) => ACCESS_WAIVABLE.has(k))).toBe(true);
    expect(red.some((k) => !ACCESS_WAIVABLE.has(k))).toBe(true);
  });
});
