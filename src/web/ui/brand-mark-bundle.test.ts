import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = resolve(import.meta.dirname, '../..');
const INDEX = resolve(src, 'generated/brand-marks.ts');

const resolveImport = (from: string, spec: string): string | null => {
  const base = spec.startsWith('@/')
    ? resolve(src, spec.slice(2))
    : spec.startsWith('.')
      ? resolve(dirname(from), spec)
      : null;
  if (!base) return null;
  return (
    [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')].find(
      (p) => /\.(tsx?)$/.test(p) && existsSync(p),
    ) ?? null
  );
};

/** Files reachable from `entry` by static imports and re-exports only; dynamic import() is a lazy edge. */
function staticGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, 'utf8');
    for (const [, spec = ''] of code.matchAll(
      /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g,
    )) {
      const next = resolveImport(file, spec);
      if (next) walk(next);
    }
  };
  walk(entry);
  return seen;
}

describe('brand marks stay out of the entry bundles', () => {
  it.each(['web/main.tsx', 'web/scan/main.tsx'])(
    '%s does not statically import the marks',
    (entry) => {
      const graph = staticGraph(resolve(src, entry));
      expect(graph.size).toBeGreaterThan(20);
      expect(graph.has(INDEX), `${entry} -> index`).toBe(false);
    },
  );

  it('keeps the component itself off the all-brands index', () => {
    expect(staticGraph(resolve(src, 'web/ui/brand-mark.tsx')).has(INDEX)).toBe(false);
  });
});
