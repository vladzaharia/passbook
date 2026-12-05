import { describe, expect, it } from 'vitest';
import { presetValues } from '@/shared/contracts/entitlements.ts';
import { viewOfValues } from '../../plan/limits.ts';
import { planBrief } from './plan-tile.tsx';

describe('planBrief', () => {
  it('reads the headline limits with real labels and singular counts', () => {
    expect(planBrief(viewOfValues(presetValues('trial')).limits)).toBe(
      '2 members · 50 passes · 1 scanner',
    );
  });

  it('says Unlimited for no cap and leaves a zero cap out', () => {
    const brief = planBrief([
      { key: 'members', label: 'Members', limit: null, used: null, state: 'ok' },
      { key: 'scanning.devices', label: 'Scanner devices', limit: 0, used: null, state: 'ok' },
    ]);
    expect(brief).toBe('Unlimited members');
  });
});
