import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe('tag-record-issue boundary', () => {
  it('is not imported by anything under src/web', () => {
    const offenders = files(join(__dirname, '..', 'web')).filter((f) =>
      /tag-record-issue/.test(readFileSync(f, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
