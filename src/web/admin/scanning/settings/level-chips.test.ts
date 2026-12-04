import { describe, expect, it } from 'vitest';
import { levelChips } from './level-chips.tsx';

const sign = (badgesEnabled: boolean) => ({ badgesEnabled, staffPin: true });

describe('levelChips', () => {
  it('top is Polaris ID only', () => {
    expect(levelChips('top', sign(true))).toEqual({ qualify: [['polaris']], struck: [] });
  });

  it('high is a badge and PIN, plus the staff PIN while badges are off', () => {
    expect(levelChips('high', sign(true)).qualify).toEqual([
      ['rolling', 'pin'],
      ['secure-nfc', 'pin'],
    ]);
    expect(levelChips('high', sign(false)).qualify).toContainEqual(['staff-pin']);
  });

  it('medium keeps rolling, secure tags and the staff PIN; strikes static codes', () => {
    const set = levelChips('medium', sign(true));
    expect(set.qualify).toEqual([['rolling'], ['secure-nfc'], ['staff-pin']]);
    expect(set.struck).toEqual(['static', 'printed', 'basic-nfc']);
  });

  it('low takes every badge; door access never lists the staff PIN', () => {
    expect(levelChips('low', sign(true)).struck).toEqual([]);
    const door = levelChips('low', { badgesEnabled: true, staffPin: false });
    expect(door.qualify.flat()).not.toContain('staff-pin');
  });
});
