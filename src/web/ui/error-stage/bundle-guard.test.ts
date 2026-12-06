import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = resolve(import.meta.dirname, '../..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

const BANNED = /error-stage|error-scenes/;

// The scenes are for the error pages only. The door's surfaces and the marketing site never import them.
describe('bundle guard', () => {
  it.each(['scan', 'marketing', 'developers', 'portal'])(
    'src/web/%s never imports the scenes',
    (dir) => {
      const hits = sources(join(web, dir)).filter((f) => BANNED.test(readFileSync(f, 'utf8')));
      expect(hits).toEqual([]);
    },
  );

  it('only the error card imports the stage', () => {
    const hits = sources(web)
      .filter((f) => /from '[^']*error-stage\//.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(web.length + 1))
      .filter((f) => !f.startsWith('ui/error-stage/'));
    expect(hits).toEqual(['ui/error-card/error-card.tsx']);
  });
});
