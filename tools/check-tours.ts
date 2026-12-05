// Every element a tour step points at must exist: each step's target, narrow target and fallback is
// declared by some `data-tour="..."` (or a quoted literal inside `data-tour={...}`) under src/web.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TourStep } from '../src/shared/tours/types.ts';
import { loadTours } from './gen-tours.ts';

const root = resolve(import.meta.dirname, '..');

/** The `data-tour` ids a source file declares. */
export function declaredIds(source: string): string[] {
  const ids: string[] = [];
  for (const m of source.matchAll(/data-tour="([\w-]+)"/g)) ids.push(m[1] as string);
  for (const m of source.matchAll(/data-tour=\{([^}]*)\}/g))
    for (const q of (m[1] as string).matchAll(/'([\w-]+)'/g)) ids.push(q[1] as string);
  return ids;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

if (import.meta.main) {
  const declared = new Set(
    walk(resolve(root, 'src/web')).flatMap((f) => declaredIds(readFileSync(f, 'utf8'))),
  );
  const missing = new Set<string>();
  for (const tour of await loadTours()) {
    const mod = (await import(
      pathToFileURL(resolve(root, `src/shared/tours/${tour.id}.ts`)).href
    )) as {
      fallbacks?: Record<string, TourStep>;
    };
    const steps = [...tour.steps, ...Object.values(mod.fallbacks ?? {})];
    for (const s of steps)
      for (const id of [s.target, s.narrowTarget])
        if (id && !declared.has(id)) missing.add(`${tour.id}: data-tour="${id}"`);
  }
  if (missing.size) {
    console.error(`Tour targets no element declares:\n  ${[...missing].join('\n  ')}`);
    process.exit(1);
  }
  console.log(`check-tours: ${declared.size} targets declared`);
}
