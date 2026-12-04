// The computed pins behind the reviewed raw writes and opaque interpolations. `npm run gen` writes
// authority-scope-pins.generated.json (tools/gen-authority-pins.ts); nobody edits it, the PR diff is the review.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Pins {
  /** Per file, the sorted `table:fingerprint` ids of its raw guarded writes. */
  writes: Record<string, string[]>;
  /** Per file, the `opaqueHash` of the source behind its opaque interpolations. */
  opaque: Record<string, string>;
}

export const PINS_FILE = join(import.meta.dirname, 'authority-scope-pins.generated.json');

export const PINS: Pins = existsSync(PINS_FILE)
  ? (JSON.parse(readFileSync(PINS_FILE, 'utf8')) as Pins)
  : { writes: {}, opaque: {} };
