import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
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

// Operator, kiosk and customer-display code live under src/web/scan, so that tree covers them.
// The paths are asserted so the guard cannot go blind if they move.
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

  it.each(['scan/operator', 'scan/kiosk', 'scan/customer-display.tsx'])('guards %s', (dir) => {
    expect(existsSync(join(web, dir))).toBe(true);
  });

  it('the walker fails on an import() it cannot follow', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'graph-')), 'dyn.ts');
    writeFileSync(
      file,
      ['const a = 1;', 'export const load = (n: string) => import(`./$' + '{n}.ts`);', ''].join(
        '\n',
      ),
    );
    expect(() => importGraph(file)).toThrow(/dyn\.ts:2: import\(\) with a non-literal/);
  });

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
    // main.tsx prefetches the offline scene at idle; scan/main.tsx has no such import.
    expect(hits.sort()).toEqual(['main.tsx', 'ui/error-card/error-card.tsx']);
  });
});
