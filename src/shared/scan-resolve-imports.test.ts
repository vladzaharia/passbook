import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importEdges } from '../../test/helpers/import-graph.ts';

const src = resolve(import.meta.dirname, '..');
const resolver = join(src, 'shared/scan-resolve.ts');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/** Every client-reachable file that imports the resolver, directly or through other files. */
function reachesResolver(files: string[]): Set<string> {
  const hits = new Set([resolver]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const file of files)
      if (!hits.has(file) && importEdges(file).some((to) => hits.has(to))) {
        hits.add(file);
        grew = true;
      }
  }
  return hits;
}

describe('scan-resolve stays on the server', () => {
  it('is imported by nothing under src/web, directly or transitively', () => {
    const shared = ['shared', 'passkit', 'web', 'generated'].flatMap((d) => sources(join(src, d)));
    const web = reachesResolver(shared);
    const offenders = [...web].filter((f) => f.startsWith(join(src, 'web/')));
    expect(offenders).toEqual([]);
  });

  it('would catch a web file that imports it', () => {
    expect(importEdges(join(src, 'worker/modules/scan/resolved-settings.ts'))).toContain(resolver);
  });
});
