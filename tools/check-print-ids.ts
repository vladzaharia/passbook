// Print design, slot and motif ids are permanent: templates and stored prints name them. Compares the
// generated id table with the base ref's; an id that is gone must be an alias now (01 2.3).
// Base: $PRINT_IDS_BASE, else $OPENAPI_BASE, else origin/main. Without that ref (shallow clone, or the
// registry is new) it is skipped.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PrintIds } from './gen-print-designs.ts';
import { showAt } from './lib/git-show.ts';

const root = resolve(import.meta.dirname, '..');
const FILE = 'src/generated/print-designs.ts';

/** The one-line `PRINT_IDS` table in the generated file. */
export function readIds(source: string): PrintIds | null {
  const line = /^export const PRINT_IDS = (.*);$/m.exec(source)?.[1];
  return line ? (JSON.parse(line) as PrintIds) : null;
}

/** Every id in `base` that `current` no longer answers to, by id or alias. */
export function lostIds(base: PrintIds, current: PrintIds): string[] {
  const lost: string[] = [];
  const designs = Object.entries(current.designs);
  const find = (id: string) =>
    current.designs[id] ?? designs.find(([, d]) => d.aliases.includes(id))?.[1];
  for (const [id, was] of Object.entries(base.designs)) {
    for (const alias of was.aliases)
      if (!find(alias)) lost.push(`design ${alias} (alias of ${id})`);
    const now = find(id);
    if (!now) {
      lost.push(`design ${id}`);
      continue;
    }
    const slots = new Set(now.slots);
    for (const slot of was.slots) if (!slots.has(slot)) lost.push(`slot ${id}/${slot}`);
  }
  const motifs = new Set(current.motifs);
  for (const m of base.motifs) if (!motifs.has(m)) lost.push(`motif ${m}`);
  return lost;
}

if (import.meta.main) {
  const ref = process.env.PRINT_IDS_BASE ?? process.env.OPENAPI_BASE ?? 'origin/main';
  const before = showAt(root, ref, FILE);
  const base = before ? readIds(before) : null;
  if (!base) {
    console.log(`check-print-ids: no ${FILE} at ${ref}; skipped`);
  } else {
    const current = readIds(readFileSync(resolve(root, FILE), 'utf8'));
    if (!current) {
      console.error(`check-print-ids: ${FILE} has no PRINT_IDS line; run npm run gen`);
      process.exit(1);
    }
    const lost = lostIds(base, current);
    if (lost.length > 0) {
      console.error(
        `check-print-ids: removed without an alias (add the old id to \`aliases\`):\n${lost.map((l) => `  ${l}`).join('\n')}`,
      );
      process.exit(1);
    }
    console.log(
      `check-print-ids: ${Object.keys(current.designs).length} designs keep every id since ${ref}`,
    );
  }
}
