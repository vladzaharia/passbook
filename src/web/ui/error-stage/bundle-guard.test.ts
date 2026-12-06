import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importGraph } from '../../../../test/helpers/import-graph.ts';

const web = resolve(import.meta.dirname, '../..');
const stageDir = join(web, 'ui/error-stage');
const assetsDir = resolve(web, '../../assets/error-scenes');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.|test-fixtures|test-utils/.test(name)
      ? [path]
      : [];
  });
}

const reachesScenes = (file: string) =>
  [...importGraph(file)].some((f) => f.startsWith(stageDir) || f.startsWith(assetsDir));

// The scenes are for the error pages only. The door's surfaces and the marketing site never reach
// them, directly or through any import path, lazy or not.
describe('bundle guard', () => {
  it.each(['scan', 'marketing', 'developers', 'portal'])(
    'nothing under src/web/%s reaches the stage, the rig or a scene',
    (dir) => {
      const hits = sources(join(web, dir))
        .filter(reachesScenes)
        .map((f) => f.slice(web.length + 1));
      expect(hits).toEqual([]);
    },
  );

  it('the walker follows a transitive path', () => {
    const graph = importGraph(join(web, 'ui/error-card/error-card.tsx'));
    expect([...graph].some((f) => f.endsWith('error-stage/mount-stage.ts'))).toBe(true);
    expect([...graph].some((f) => f.endsWith('error-stage/load.ts'))).toBe(true);
  });

  it('only the error card imports the stage', () => {
    const hits = sources(web)
      .filter((f) => /from '[^']*error-stage\//.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(web.length + 1))
      .filter((f) => !f.startsWith('ui/error-stage/'));
    expect(hits).toEqual(['ui/error-card/error-card.tsx']);
  });
});
