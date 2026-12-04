import { describe, expect, it } from 'vitest';
import { type GitRunner, migrationPrefixFrom } from './migration-prefix-from.ts';

const tree = 'migrations/0001_a.sql\nmigrations/0466_b.sql\nmigrations/0467_c.sql\n';
const git =
  (diff: string): GitRunner =>
  (args) => {
    if (args[0] === 'diff') return diff;
    if (args[0] === 'ls-tree') return tree;
    throw new Error('unexpected');
  };
const refs: string[] = [];
const spy =
  (diff: string): GitRunner =>
  (args) => {
    refs.push(args[args.indexOf('--') - 1] ?? args[2] ?? '');
    return git(diff)(args);
  };

describe('migrationPrefixFrom', () => {
  it('walks everything with CI_FULL=1', () => {
    expect(migrationPrefixFrom({ CI_FULL: '1' }, git('migrations/0470_x.sql\n'))).toBe(0);
  });
  it('starts at the lowest changed migration', () => {
    expect(migrationPrefixFrom({}, git('migrations/0470_x.sql\nmigrations/0468_y.sql\n'))).toBe(
      468,
    );
  });
  it('starts five below main when none changed', () => {
    expect(migrationPrefixFrom({}, git(''))).toBe(462);
  });
  it('walks everything when git fails', () => {
    const failing: GitRunner = () => {
      throw new Error('not a git repository');
    };
    expect(migrationPrefixFrom({}, failing)).toBe(0);
  });
  it('compares with the PR base ref when set', () => {
    refs.length = 0;
    migrationPrefixFrom({ GITHUB_BASE_REF: 'release' }, spy(''));
    expect(refs[0]).toBe('origin/release');
  });
});
