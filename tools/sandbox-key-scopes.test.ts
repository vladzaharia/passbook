import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KEY_SCOPES, TRY_REQUIRED_SCOPES } from '../src/worker/modules/developer/key-scopes.ts';

const SQL = readFileSync('migrations/0347_sandbox_key_scopes.sql', 'utf8');
const widened = [
  ...(SQL.match(/SET scopes = '(\[[^']*\])'/)?.[1]?.matchAll(/"([^"]+)"/g) ?? []),
].map((m) => m[1]);

describe('the sandbox key scopes a Workbench token needs', () => {
  it('every required scope is one a sandbox key can hold, and one 0347 backfills', () => {
    // A scope that joins TRY_REQUIRED_SCOPES makes every older sandbox key unusable (409 for good) unless a
    // migration widens the stored scopes first: add one beside 0347, and extend this list to read it.
    for (const s of TRY_REQUIRED_SCOPES) {
      expect(KEY_SCOPES, s).toContain(s);
      expect(widened, `${s} needs a backfill migration`).toContain(s);
    }
  });

  it('0347 widens to exactly the current KEY_SCOPES', () => {
    expect([...widened].sort()).toEqual([...KEY_SCOPES].sort());
  });
});
