import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ownFragmentFile } from './changelog.ts';
import {
  baseResolves,
  CHANGELOG_DIR,
  fragmentsAtBase,
  fragmentsNotAtBase,
  newestDateAtBase,
} from './changelog-files.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd,
    stdio: 'ignore',
  });
const frag = { date: '2026-12-01', changes: [] };

let root = '';
const put = (name: string) => {
  mkdirSync(join(root, CHANGELOG_DIR), { recursive: true });
  writeFileSync(join(root, CHANGELOG_DIR, name), JSON.stringify(frag));
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'changelog-files-'));
  git(root, 'init', '-q', '-b', 'main');
  put('2026-11-30-landed.json');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'base');
  vi.stubEnv('OPENAPI_BASE', 'main');
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('the base ref', () => {
  it('fails loudly in CI when it is missing, and warns locally', () => {
    vi.stubEnv('OPENAPI_BASE', 'no-such-ref');
    vi.stubEnv('CI', 'true');
    expect(() => baseResolves(root)).toThrow(/no-such-ref is not in this checkout/);
    expect(() => fragmentsNotAtBase(root)).toThrow(/no-such-ref/);
    vi.stubEnv('CI', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(baseResolves(root)).toBe(false);
    expect(fragmentsAtBase(root).size).toBe(0);
    warn.mockRestore();
  });

  it('reads the fragments the base carries', () => {
    expect([...fragmentsAtBase(root).keys()]).toEqual(['2026-11-30-landed.json']);
  });
});

describe('fragments not at base', () => {
  it('leaves a fragment the base carries alone: it is not this branch’s to re-check', () => {
    put('2026-12-01-mine.json');
    expect(fragmentsNotAtBase(root)).toEqual(['2026-12-01-mine.json']);
    expect(newestDateAtBase(root)).toBe('2026-11-30');
  });

  it('takes no file of another branch: two foreign files stay, and a new own file is made', () => {
    put('2026-12-01-sibling.json');
    put('2026-12-02-other.json');
    const added = fragmentsNotAtBase(root);
    expect(added).toEqual(['2026-12-01-sibling.json', '2026-12-02-other.json']);
    expect(ownFragmentFile(added, 'dx-mine')).toBeNull();
    expect(ownFragmentFile([...added, '2026-12-03-dx-mine.json'], 'dx-mine')).toBe(
      '2026-12-03-dx-mine.json',
    );
  });
});
