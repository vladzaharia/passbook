import { describe, expect, it } from 'vitest';
import { migrationNumberProblems } from './migration-numbers.ts';

describe('migrationNumberProblems', () => {
  it('passes unique numbers', () => {
    expect(migrationNumberProblems(['0001_a.sql', '0002_b.sql'])).toEqual({
      duplicates: [],
      malformed: [],
    });
  });

  it('reports a shared number with both files', () => {
    const { duplicates } = migrationNumberProblems(['0336_a.sql', '0336_b.sql', '0337_c.sql']);
    expect(duplicates).toEqual([{ number: '0336', files: ['0336_a.sql', '0336_b.sql'] }]);
  });

  it('reports names without a 4-digit prefix', () => {
    const { malformed } = migrationNumberProblems(['0001_a.sql', '12_b.sql', 'c.sql']);
    expect(malformed).toEqual(['12_b.sql', 'c.sql']);
  });
});
