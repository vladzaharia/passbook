import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KEY_SCOPES, TRY_REQUIRED_SCOPES } from '../src/worker/modules/developer/key-scopes.ts';

// Scopes a sandbox key held from the day sandboxes shipped. Any other required scope reached older keys only through
// a backfill migration, marked `-- sandbox-key-backfill`, that names it in its drift list.
const LAUNCH = new Set(
  TRY_REQUIRED_SCOPES.filter(
    (s) => !['logs:read', 'members:read', 'nfc:read', 'nfc:write'].includes(s),
  ),
);

const drift = readdirSync('migrations')
  .filter((f) => f.endsWith('.sql'))
  .map((f) => readFileSync(`migrations/${f}`, 'utf8'))
  .filter((sql) => sql.startsWith('-- sandbox-key-backfill'))
  .flatMap((sql) =>
    [...(sql.match(/NOT IN \(('[^)]*)\)\)/)?.[1]?.matchAll(/'([^']+)'/g) ?? [])].map((m) => m[1]),
  );

describe('the sandbox key scopes a Workbench token needs', () => {
  it('every required scope is one a sandbox key can hold', () => {
    for (const s of TRY_REQUIRED_SCOPES) expect(KEY_SCOPES, s).toContain(s);
  });

  it('every required scope a launch key lacked is named by a backfill migration', () => {
    // A scope that joins TRY_REQUIRED_SCOPES makes every older sandbox key unusable (409 for good) unless a
    // migration marked `-- sandbox-key-backfill` revokes them first: add one, and name the scope in its drift list.
    for (const s of TRY_REQUIRED_SCOPES) {
      if (!LAUNCH.has(s)) expect(drift, `${s} needs a backfill migration`).toContain(s);
    }
  });
});
