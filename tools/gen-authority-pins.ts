// Writes tools/authority-scope-pins.generated.json: the raw-write ids and opaque hashes of the files
// that have a hand-written entry in the two allowlists. `--check` fails when the file is stale.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { rawWriteStatements, root, sources } from './authority-scope.ts';
import { RAW_WRITE_ALLOWLIST } from './authority-scope-allowlists.ts';
import { opaqueHash } from './authority-scope-opaque.ts';
import { OPAQUE_ALLOWLIST } from './authority-scope-opaque-allowlist.ts';
import { PINS_FILE, type Pins } from './authority-scope-pins.ts';

const sorted = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export function computePins(files: ReadonlyMap<string, string>): Pins {
  const writes: Pins['writes'] = {};
  for (const rel of Object.keys(RAW_WRITE_ALLOWLIST))
    writes[rel] = rawWriteStatements(files.get(rel) ?? '', { rel, files });
  const opaque: Pins['opaque'] = {};
  for (const [rel, entry] of Object.entries(OPAQUE_ALLOWLIST))
    opaque[rel] = opaqueHash(rel, files, entry.via);
  return { writes: sorted(writes), opaque: sorted(opaque) };
}

/** True when the file on disk differs from what the generator would write. */
export const pinsStale = (current: string, next: string): boolean => current !== next;

if (import.meta.main) {
  const files = new Map<string, string>();
  for (const file of sources(join(root, 'src/worker')))
    files.set(relative(root, file), readFileSync(file, 'utf8'));
  const next = `${JSON.stringify(computePins(files), null, 2)}\n`;
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(PINS_FILE, 'utf8');
    } catch {
      // a missing file is stale
    }
    if (pinsStale(current, next)) {
      process.stderr.write(
        'tools/authority-scope-pins.generated.json is stale: run `npm run gen` and review the diff\n',
      );
      process.exit(1);
    }
  } else writeFileSync(PINS_FILE, next);
}
