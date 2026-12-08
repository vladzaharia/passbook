import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const SRC = resolve(import.meta.dirname, '../../src');
const SOURCE = /\.(tsx?|jsx?)$/;

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/')
    ? resolve(SRC, spec.slice(2))
    : spec.startsWith('.')
      ? resolve(dirname(from), spec)
      : null;
  if (!base) return null;
  return (
    [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')].find(
      (p) => SOURCE.test(p) && existsSync(p),
    ) ?? null
  );
}

const STATIC =
  /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
const OPAQUE = /(?<![.\w$])import\((?!\s*['"][^'"]+['"]\s*\))/g;
const DYNAMIC = /(?<![.\w$])import\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Edges are read and parsed once per run: the bundle guard walks the graph from every file. */
const edgeCache = new Map<string, string[]>();

/**
 * The files `file` imports directly, in order, following the same rules as `importGraph`. An
 * `import()` with a non-literal argument throws with file:line.
 */
export function importEdges(file: string, options: { dynamic?: boolean } = {}): string[] {
  const key = `${options.dynamic === false ? 's' : 'd'}:${file}`;
  const hit = edgeCache.get(key);
  if (hit) return hit;
  const code = readFileSync(file, 'utf8');
  for (const m of code.matchAll(OPAQUE)) {
    const line = code.slice(0, m.index).split('\n').length;
    throw new Error(`${file}:${line}: import() with a non-literal argument cannot be followed`);
  }
  const specs = [...code.matchAll(STATIC)].map((m) => m[1] ?? m[2] ?? '');
  if (options.dynamic !== false) specs.push(...[...code.matchAll(DYNAMIC)].map((m) => m[1] ?? ''));
  const edges = specs
    .map((spec) => resolveImport(file, spec))
    .filter((next): next is string => !!next);
  edgeCache.set(key, edges);
  return edges;
}

/**
 * Every file reachable from `entry` through relative and `@/` imports and re-exports. Dynamic
 * `import()` with a literal path counts too unless `dynamic` is false (a lazy edge). An `import()`
 * with a non-literal argument is an edge the walker cannot follow: it throws with file:line.
 */
export function importGraph(entry: string, options: { dynamic?: boolean } = {}): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of importEdges(file, options)) walk(next);
  };
  walk(entry);
  return seen;
}
