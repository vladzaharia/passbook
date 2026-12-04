import { describe, expect, it } from 'vitest';
import type { LimitRow } from '../../plan/limits.ts';
import { planBrief } from './plan-tile.tsx';

const row = (key: string, label: string, limit: number | null) =>
  ({ key, label, limit, used: null, state: 'ok' }) as unknown as LimitRow;

describe('planBrief', () => {
  it('joins the headline limits in one line', () => {
    expect(planBrief([row('members', 'Users', 3), row('passes.live', 'Passes', 500)])).toBe(
      '3 users · 500 passes',
    );
  });

  it('leaves out a zero cap and other rows, and says Unlimited for no cap', () => {
    expect(
      planBrief([
        row('scanning.devices', 'Scanners', 0),
        row('api.keys', 'API keys', 4),
        row('members', 'Users', null),
      ]),
    ).toBe('Unlimited users');
  });
});
