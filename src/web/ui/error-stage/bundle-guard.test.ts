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
import { importEdges, importGraph } from '../../../../test/helpers/import-graph.ts';

const web = resolve(import.meta.dirname, '../..');
const stageDir = join(web, 'ui/error-stage');
const assetsDir = resolve(web, '../../assets/error-scenes');
// The rig moved out to be shared with the screen stage; it is still the error scenes' rig.
const rigDirs = [join(web, 'ui/scene-rig'), resolve(web, '../../assets/scene-rig')];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.|test-fixtures|test-utils/.test(name)
      ? [path]
      : [];
  });
}

const isScene = (f: string) =>
  f.startsWith(stageDir) || f.startsWith(assetsDir) || rigDirs.some((d) => f.startsWith(d));

/** Every file that reaches the stage or a scene: parse each file's edges once, then walk back from the scene files. */
const edgeCache = new Map<string, string[]>();
const slotFile = join(web, 'ui/screen-stage/slot.tsx');
const edges = (file: string) => {
  // The screen slot ships in page chunks and only type-imports the lazy stage: its edges are not followed (screen-stage/bundle-guard.test.ts holds that line).
  if (file === slotFile) return [];
  const cached = edgeCache.get(file);
  if (cached) return cached;
  const found = importEdges(file);
  edgeCache.set(file, found);
  return found;
};

function reachingScenes(roots: string[]): Set<string> {
  const reverse = new Map<string, string[]>();
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of edges(file)) {
      reverse.set(next, [...(reverse.get(next) ?? []), file]);
      walk(next);
    }
  };
  for (const root of roots) walk(root);
  const reaching = new Set<string>();
  const back = (file: string) => {
    if (reaching.has(file)) return;
    reaching.add(file);
    for (const from of reverse.get(file) ?? []) back(from);
  };
  for (const file of seen) if (isScene(file)) back(file);
  return reaching;
}

// Operator, kiosk and customer-display code live under src/web/scan, so that tree covers them.
// The paths are asserted so the guard cannot go blind if they move.
// The scenes are for the error pages only. The door's surfaces and the marketing site never reach
// them, directly or through any import path, lazy or not.
describe('bundle guard', () => {
  it.each(['scan', 'marketing', 'developers', 'portal'])(
    'nothing under src/web/%s reaches the stage, the rig or a scene',
    (dir) => {
      const files = sources(join(web, dir));
      const reaching = reachingScenes(files);
      const hits = files.filter((f) => reaching.has(f)).map((f) => f.slice(web.length + 1));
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

  it('a method named import is not an import()', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'graph-')), 'method.ts');
    writeFileSync(
      file,
      'export const go = (keys: Record<string, (n: number) => string>) => keys.import(1);\n',
    );
    expect([...importGraph(file)]).toEqual([file]);
  });

  it('the walker follows a transitive path', () => {
    const graph = importGraph(join(web, 'ui/error-card/error-card.tsx'));
    expect([...graph].some((f) => f.endsWith('error-stage/mount-stage.ts'))).toBe(true);
    expect([...graph].some((f) => f.endsWith('error-stage/load.ts'))).toBe(true);
  });

  it('error pages never reach the screen-only rig, lazily or not', () => {
    const repo = resolve(web, '../..');
    const graph = [...importGraph(join(web, 'ui/error-card/error-card.tsx'))].map((f) =>
      f.slice(repo.length),
    );
    expect(graph.some((f) => f.endsWith('scene-rig/rig.ts'))).toBe(true);
    const screenOnly = /screen-rig\.ts$|screen-ext\.(js|css)$|props-screen\.js$|screen-stage\//;
    expect(graph.filter((f) => screenOnly.test(f))).toEqual([]);
  });

  it('only the error card imports the stage', () => {
    const hits = sources(web)
      .filter((f) => /from '[^']*error-stage\//.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(web.length + 1))
      .filter((f) => !f.startsWith('ui/error-stage/'));
    expect(hits.sort()).toEqual(['ui/error-card/error-card.tsx']);
  });
});
