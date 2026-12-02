import { describe, expect, it } from 'vitest';
import { planRenumber, rewriteReferences } from './renumber-plan.ts';

const base = ['0001_a.sql', '0437_b.sql'];

describe('planRenumber', () => {
  it('moves added migrations at or below the base max above it, keeping their order', () => {
    expect(planRenumber(base, ['0393_x.sql', '0100_y.sql', '0437_z.sql'])).toEqual([
      { from: '0100_y.sql', to: '0438_y.sql' },
      { from: '0393_x.sql', to: '0439_x.sql' },
      { from: '0437_z.sql', to: '0440_z.sql' },
    ]);
  });

  it('numbers after an added migration that is already above the base', () => {
    expect(planRenumber(base, ['0393_x.sql', '0450_w.sql'])).toEqual([
      { from: '0393_x.sql', to: '0451_x.sql' },
    ]);
  });

  it('plans nothing when every added migration is above the base', () => {
    expect(planRenumber(base, ['0438_x.sql'])).toEqual([]);
  });
});

describe('rewriteReferences', () => {
  const renames = [{ from: '0393_x.sql', to: '0438_x.sql' }];
  it('rewrites file names and the numeric forms', () => {
    const text =
      "readFile('0393_x.sql'); // (0393) and '0393 on\nm.filter((m) => number(m) <= 393 || number(m) < 393)";
    expect(rewriteReferences(text, renames, base)).toBe(
      "readFile('0438_x.sql'); // (0438) and '0438 on\nm.filter((m) => number(m) <= 438 || number(m) < 438)",
    );
  });

  it('leaves a bare number alone when the base uses it too', () => {
    expect(rewriteReferences('(0393) 0393_x.sql', renames, [...base, '0393_other.sql'])).toBe(
      '(0393) 0438_x.sql',
    );
  });
});
