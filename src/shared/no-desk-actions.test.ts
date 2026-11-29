import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const SELF = join(import.meta.dirname, 'no-desk-actions.test.ts');

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.(ts|tsx|json|css)$/.test(entry.name)) yield path;
  }
}

describe('no acting monitor (SD12)', () => {
  it('nothing under src reads or writes deskActions or screenActions', () => {
    const all = [...files(ROOT)];
    expect(all.length).toBeGreaterThan(500);
    const hits = all
      .filter((f) => f !== SELF && /deskActions|screenActions/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(ROOT.length + 1));
    expect(hits).toEqual([]);
  });
});
