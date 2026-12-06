// Runs after `vite build`: the main Worker's startup stays under budget. Cloudflare rejects a deploy
// whose top-level evaluation exceeds its startup CPU limit (error 10021), and that evaluation costs
// what the code loaded at startup costs: parse, then each module's top level (zod schemas, route
// specs). `wrangler check startup` profiles it, but its wall-clock numbers swing by 50 % with the
// machine's load, so the budget is the deterministic input instead: the bytes of the entry and every
// chunk it imports statically. A dynamic `import()` stays out, which is how a heavy library leaves
// startup (see pdf-fonts.ts, assistant/model/client.ts).
// Headroom (owner, 2026-12-04): the budget sits about 10 % above the measured size, rounded up.
// When it trips, first make the new weight lazy; raise the figure only for ordinary growth, and
// re-measure with `npx wrangler check startup` (min of three runs, Active under about 800 ms here).

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist/wallet');

/**
 * Eager bytes of dist/wallet (minified entry and its static chunks): 11,272,160 B measured after fontkit and
 * the Anthropic SDK went lazy; sweep 48's 12,392,893 B (the deploy that failed) must trip it, so the headroom is 6 %.
 */
export const STARTUP_BUDGET_BYTES = 12_000_000;

/** Static `from"./x.js"`, `import"./x.js"` and `export*from"./x.js"` specifiers, not `import("./x.js")`. */
const STATIC_IMPORT = /(?:\bfrom\s*|\bimport\s*)["'](\.[^"']+\.js)["']/g;

/** The entry and the files it imports statically, with their byte sizes. */
export function eagerFiles(read: (file: string) => string, entry: string): Map<string, number> {
  const seen = new Map<string, number>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    const code = read(file);
    seen.set(file, Buffer.byteLength(code));
    for (const m of code.matchAll(STATIC_IMPORT)) queue.push(join(dirname(file), m[1] as string));
  }
  return seen;
}

export function startupProblems(files: ReadonlyMap<string, number>): string[] {
  const total = [...files.values()].reduce((a, b) => a + b, 0);
  if (total <= STARTUP_BUDGET_BYTES) return [];
  const top = [...files]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([f, n]) => `${f} ${n} B`)
    .join(', ');
  return [
    `Worker startup code is ${total} B, over the ${STARTUP_BUDGET_BYTES} B budget (largest: ${top}). Load the new weight lazily with import().`,
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const files = eagerFiles((f) => readFileSync(f, 'utf8'), join(dist, 'index.js'));
  const total = [...files.values()].reduce((a, b) => a + b, 0);
  const problems = startupProblems(files);
  console.log(`worker startup: ${files.size} files, ${total} B of ${STARTUP_BUDGET_BYTES} B`);
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }
}
