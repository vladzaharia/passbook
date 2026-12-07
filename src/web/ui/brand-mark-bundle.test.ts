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

/** Motion, dust, scene and stage code: the engine, its moving marks and hooks, the error stage and its card, the scanner's stage scene. */
const HEAVY =
  /\/lib\/brand-motion\/|\/ui\/(?:brand-mark-motion|use-brand-motion|error-stage\/|error-card\/)|stage-scene|\/dust\./;
const heavy = (graph: Set<string>) =>
  [...graph].filter((f) => HEAVY.test(f)).map((f) => f.slice(src.length + 1));

/** The `import('...')` edges inside `graph` whose target reaches heavy code: the lazy doors to it. */
function heavyDoors(graph: Set<string>): string[] {
  const doors: string[] = [];
  for (const file of graph) {
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(DYNAMIC)) {
      const next = resolveImport(file, spec ?? '');
      if (next && heavy(staticGraph(next, true)).length > 0)
        doors.push(`${file.slice(src.length + 1)} -> ${next.slice(src.length + 1)}`);
    }
  }
  return doors.sort();
}

// Entries, not guesses: each file is asserted to exist, so the guard cannot go blind if one moves.
// Lobby (the kiosk) boots through boot/kiosk-boot.tsx; Marquee (the customer display) is
// customer-display.tsx, loaded by scan/main.tsx; the Developers entry is developers.html's script.
const ENTRIES = {
  Developers: 'web/developers/main.tsx',
  Lobby: 'web/scan/boot/kiosk-boot.tsx',
  Marquee: 'web/scan/customer-display.tsx',
  Live: 'web/scan/live/live-screen.tsx',
} as const;

describe('Developers, Lobby, Marquee and the live screen never import motion, dust, scene or stage code', () => {
  it.each(Object.entries(ENTRIES))('%s entry %s exists and is a real graph', (_name, entry) => {
    expect(existsSync(resolve(src, entry))).toBe(true);
    expect(staticGraph(resolve(src, entry)).size).toBeGreaterThan(5);
  });

  it.each(['Developers', 'Lobby', 'Marquee', 'Live'] as const)('%s: not statically', (name) => {
    expect(heavy(staticGraph(resolve(src, ENTRIES[name])))).toEqual([]);
  });

  it.each(['Lobby', 'Marquee', 'Live'] as const)('%s: not even lazily', (name) => {
    expect(heavy(staticGraph(resolve(src, ENTRIES[name]), true))).toEqual([]);
  });

  it('Developers reaches motion only through listed lazy doors, and never the stage or a scene', () => {
    const graph = staticGraph(resolve(src, ENTRIES.Developers));
    // Buddy init loads the engine directly; the account island (loaded by islands.ts) carries the
    // use-brand-motion hook, which itself imports the engine on demand.
    expect(heavyDoors(graph)).toEqual([
      'web/developers/shell/buddies.ts -> web/lib/brand-motion/brand-motion.ts',
      'web/developers/shell/islands.ts -> web/developers/shell/account.ts',
      'web/developers/shell/islands.ts -> web/developers/shell/moved.ts',
      'web/developers/shell/islands.ts -> web/developers/shell/operations.ts',
    ]);
    const lazy = heavy(staticGraph(resolve(src, ENTRIES.Developers), true));
    expect(
      lazy.filter((f) => !/^web\/lib\/brand-motion\/|^web\/ui\/use-brand-motion\.ts$/.test(f)),
    ).toEqual([]);
  });
});
