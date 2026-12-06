import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { namedAssets } from './marked-assets.ts';

const CHUNK = /^\/assets\/brand-motion-[\w-]+\.js$/;
/** A moving mark placed in JSX: `motion="in"` or `motion={...}`. */
const PLACEMENT = /\smotion=["{]/;

/**
 * The brand motion chunk, found by its file name (`brand-motion-<hash>.js`) and checked for the
 * engine's marker. With no chunk built, a `motion=` placement in `placed` is an error: a placement
 * that never loads the engine would leave its mark hidden or still.
 */
export function brandMotionAssets(
  read: (url: string) => string,
  assets: readonly string[],
  initial: readonly string[],
  marker: string,
  placed: readonly string[],
): { present: boolean; files: string[]; errors: string[] } {
  const chunks = assets.filter((f) => CHUNK.test(f));
  if (chunks.length === 0)
    return {
      present: false,
      files: [],
      errors: placed.map((f) => `${f} places a moving mark but no brand-motion chunk was built`),
    };
  const { files, errors } = namedAssets(read, assets, initial, 'brand-motion');
  for (const f of chunks)
    if (!read(f).includes(marker)) errors.push(`${f} does not carry ${marker}`);
  return { present: true, files, errors };
}

/** Source files under `dir` that place a moving mark; tests and dev tools are left out. */
export function brandMotionPlacements(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) {
        if (name !== 'dev') walk(p);
      } else if (name.endsWith('.tsx') && !name.includes('.test.')) {
        if (PLACEMENT.test(readFileSync(p, 'utf8'))) out.push(p);
      }
    }
  };
  walk(dir);
  return out;
}
