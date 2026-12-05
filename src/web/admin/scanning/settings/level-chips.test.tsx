import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BADGE_FACTORS, levelOf, meets } from '@/shared/contracts/assurance.ts';
import { LevelChips, levelChips } from './level-chips.tsx';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';

const sign = (badgesEnabled: boolean) => ({ badgesEnabled, staffPin: true });

describe('levelChips', () => {
  it('top is Polaris ID only', () => {
    expect(levelChips('top', sign(true))).toEqual({ qualify: [['polaris']], struck: [] });
  });

  it('high lists every badge with a PIN, and the staff PIN while badges are off', () => {
    const set = levelChips('high', sign(true));
    expect(set.qualify.map((g) => g[0]).sort()).toEqual([...BADGE_FACTORS].sort());
    expect(set.qualify.every((g) => g[1] === 'pin' && g.length === 2)).toBe(true);
    expect(set.struck).toEqual([]);
    expect(levelChips('high', sign(false)).qualify).toEqual([['staff-pin']]);
  });

  it('lists only the staff PIN at every level while badges are off', () => {
    for (const level of ['low', 'medium', 'high'] as const)
      expect(levelChips(level, sign(false))).toEqual({ qualify: [['staff-pin']], struck: [] });
  });

  it('agrees with levelOf for every badge, alone and with a personal PIN', () => {
    for (const level of ['low', 'medium', 'high'] as const) {
      const { qualify } = levelChips(level, sign(true));
      for (const factor of BADGE_FACTORS) {
        const alone = meets(levelOf({ factor, pin: 'none', badgesEnabled: true }), level);
        const paired = meets(levelOf({ factor, pin: 'personal', badgesEnabled: true }), level);
        expect(qualify.some((g) => g.length === 1 && g[0] === factor)).toBe(alone);
        expect(qualify.some((g) => g.length === 2 && g[0] === factor)).toBe(!alone && paired);
      }
    }
  });

  it('medium keeps rolling, secure tags and the staff PIN; static codes need a PIN', () => {
    const set = levelChips('medium', sign(true));
    expect(set.qualify.slice(0, 3)).toEqual([['rolling'], ['secure-nfc'], ['staff-pin']]);
    expect(set.qualify.slice(3)).toEqual([
      ['static', 'pin'],
      ['printed', 'pin'],
      ['basic-nfc', 'pin'],
    ]);
    expect(set.struck).toEqual(['static', 'printed', 'basic-nfc']);
  });

  it('low takes every badge; door access never lists the staff PIN or a PIN pair', () => {
    expect(levelChips('low', sign(true)).struck).toEqual([]);
    const door = levelChips('medium', { badgesEnabled: true, staffPin: false });
    expect(door.qualify).toEqual([['rolling'], ['secure-nfc']]);
    expect(door.struck).toEqual(['static', 'printed', 'basic-nfc']);
  });
});

describe('LevelChips', () => {
  it('keeps struck chips out of the qualifying list, in a list of their own', () => {
    render(<LevelChips set={levelChips('medium', { badgesEnabled: true, staffPin: false })} />);
    const ok = screen.getByRole('list', { name: C.qualifies });
    const no = screen.getByRole('list', { name: C.notEnough });
    expect(within(ok).queryByTestId('cred-static')).not.toBeInTheDocument();
    expect(within(ok).getByTestId('cred-rolling')).toBeInTheDocument();
    expect(within(no).getByTestId('cred-static')).toBeInTheDocument();
  });

  it('has no Not enough list when nothing falls short', () => {
    render(<LevelChips set={levelChips('low', sign(true))} />);
    expect(screen.queryByRole('list', { name: C.notEnough })).not.toBeInTheDocument();
  });
});
