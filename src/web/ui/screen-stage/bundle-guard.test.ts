import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importEdges, importGraph } from '../../../../test/helpers/import-graph.ts';

const web = resolve(import.meta.dirname, '../..');
const repo = resolve(web, '../..');
const stageDir = join(web, 'ui/screen-stage');
const slot = join(stageDir, 'slot.tsx');
const rel = (f: string) => f.slice(repo.length + 1);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/**
 * Files only a lazy chunk may load: the stage, the rig and its screen extension, the scenes.
 * The error stage's shell and the rig loader stub are static in the Console by design (its own guard covers them).
 */
const isScreenSide = (f: string) =>
  (f.startsWith(stageDir) && f !== slot) ||
  (/\/scene-rig\//.test(f) && !/\/scene-rig\/(load-rig|types)\.ts$/.test(f)) ||
  f.includes('/assets/screen-scenes/') ||
  f.includes('/assets/scene-rig/') ||
  f.includes('/assets/error-scenes/');

/** Value imports and side-effect or re-export edges in slot.tsx source; only react and ./slot.css may be static. */
function slotStaticEdges(code: string) {
  const values = [...code.matchAll(/^import\s+(?!type\b)[^;]*?from\s*['"]([^'"]+)['"]/gm)].map(
    (m) => m[1],
  );
  const bare = [...code.matchAll(/^\s*import\s*['"]([^'"]+)['"]|^\s*export\s[^;]*?\sfrom\s/gm)].map(
    (m) => m[1] ?? 're-export',
  );
  return { values, bare };
}

/** The static closure of an entry. slot.tsx is the lazy boundary: its own imports are types and `import()`, so the walk stops there. */
function staticClosure(entry: string): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file === slot) return;
    for (const next of importEdges(file, { dynamic: false })) walk(next);
  };
  walk(entry);
  return seen;
}

// Nothing renders the slot yet; when Marquee and Lobby do, these still hold.
describe('screen stage bundle guard', () => {
  it.each(['main.tsx', 'scan/main.tsx'])(
    'the static closure of src/web/%s holds nothing of the stage, the rig or a scene',
    (entry) => {
      const hits = [...staticClosure(join(web, entry))].filter(isScreenSide).map(rel);
      expect(hits).toEqual([]);
    },
  );

  it('the guard paths exist', () => {
    for (const p of [
      'main.tsx',
      'scan/main.tsx',
      'ui/scene-rig/screen-rig.ts',
      'ui/screen-stage/load.ts',
    ])
      expect(statSync(join(web, p)).isFile()).toBe(true);
  });

  it('slot.tsx has no value import beyond react, and one side-effect import: ./slot.css', () => {
    const { values, bare } = slotStaticEdges(readFileSync(slot, 'utf8'));
    expect(values).toEqual(['react']);
    expect(bare).toEqual(['./slot.css']);
  });

  it('any other side-effect import or re-export in slot.tsx would fail the check', () => {
    expect(slotStaticEdges("import './slot.css';\nimport './mount-screen.ts';").bare).toEqual([
      './slot.css',
      './mount-screen.ts',
    ]);
    expect(slotStaticEdges("import './slot.css';\nexport { a } from './load.ts';").bare).toEqual([
      './slot.css',
      're-export',
    ]);
    expect(slotStaticEdges("import { a } from './load.ts';").values).toEqual(['./load.ts']);
  });

  it('error pages reach no part of the screen stage, lazily or not', () => {
    const graph = [...importGraph(join(web, 'ui/error-card/error-card.tsx'))].map(rel);
    expect(graph.some((f) => f.endsWith('scene-rig/rig.ts'))).toBe(true);
    expect(
      graph.filter((f) =>
        /screen-stage\/|screen-rig\.ts|screen-ext|props-screen|screen-scenes/.test(f),
      ),
    ).toEqual([]);
  });

  it('screen-stage never reaches error-stage or the error scenes', () => {
    const files = sources(stageDir);
    const hits = files.flatMap((f) =>
      [...importGraph(f)].filter((g) => /error-stage\/|assets\/error-scenes\//.test(g)).map(rel),
    );
    expect(hits).toEqual([]);
  });

  it('only slot.tsx imports the lazy stage modules (load, mount-screen)', () => {
    const hits = sources(web)
      .filter((f) => f !== slot && !f.startsWith(stageDir))
      .flatMap((f) =>
        importEdges(f)
          .filter((g) => g === join(stageDir, 'load.ts') || g === join(stageDir, 'mount-screen.ts'))
          .map(() => rel(f)),
      );
    expect(hits).toEqual([]);
  });

  it('the rig extension and the scenes load only through screen-stage/load.ts', () => {
    const owners = (pred: (g: string) => boolean) =>
      sources(web)
        .filter((f) => importEdges(f).some(pred))
        .map(rel)
        .sort();
    expect(owners((g) => g.endsWith('scene-rig/screen-rig.ts'))).toEqual([
      'src/web/ui/screen-stage/load.ts',
    ]);
    // Every scene file is imported by load.ts alone (none yet is fine: the list is then empty).
    for (const o of owners((g) => g.includes('/assets/screen-scenes/')))
      expect(o).toBe('src/web/ui/screen-stage/load.ts');
  });

  it('marketing, developers and portal never reach the screen stage', () => {
    for (const dir of ['marketing', 'developers', 'portal']) {
      const hits = sources(join(web, dir)).filter((f) => [...importGraph(f)].some(isScreenSide));
      expect(hits.map(rel)).toEqual([]);
    }
  });
});
