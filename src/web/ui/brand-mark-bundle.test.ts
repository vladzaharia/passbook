import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

const STATIC =
  /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
const DYNAMIC = /import\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Files reachable from `entry` by static imports and re-exports only; dynamic import() is a lazy edge. */
function staticGraph(entry: string, lazy = false): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = readFileSync(file, 'utf8');
    const edges = [...code.matchAll(STATIC), ...(lazy ? code.matchAll(DYNAMIC) : [])];
    for (const [, a, b] of edges) {
      const next = resolveImport(file, a ?? b ?? '');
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

const MOTION = resolve(src, 'web/lib/brand-motion/brand-motion.ts');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(resolve(dir, d.name)) : [resolve(dir, d.name)],
  );

describe('the brand motion engine is one lazy chunk', () => {
  it('stays out of the console entry', () => {
    const graph = staticGraph(resolve(src, 'web/main.tsx'));
    expect([...graph].filter((f) => f.includes('/lib/brand-motion/'))).toEqual([]);
  });

  it('is loaded only through the motion hook', () => {
    const hook = resolve(src, 'web/ui/use-brand-motion.ts');
    expect(staticGraph(hook).has(MOTION)).toBe(false);
    expect(staticGraph(hook, true).has(MOTION)).toBe(true);
  });

  it('leaves the still marks free of motion, so scanner screens can show them', () => {
    const still = staticGraph(resolve(src, 'web/ui/brand-mark.tsx'), true);
    expect([...still].filter((f) => /brand-motion|brand-mark-motion/.test(f))).toEqual([]);
    expect(staticGraph(resolve(src, 'web/ui/brand-mark-motion.tsx'), true).has(MOTION)).toBe(true);
  });

  it('never reaches the scanner, Lobby or Marquee screens, even lazily', () => {
    expect(staticGraph(resolve(src, 'web/scan/main.tsx'), true).has(MOTION)).toBe(false);
    const named = files(resolve(src, 'web/scan')).filter((f) =>
      /brand-motion|brand-mark-motion|Motion(?:BrandMark|BrandLockup|BrandPill)/.test(
        readFileSync(f, 'utf8'),
      ),
    );
    expect(named).toEqual([]);
  });
});
