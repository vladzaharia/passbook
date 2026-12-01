import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KEY_SCOPES, TRY_REQUIRED_SCOPES } from '../src/worker/modules/developer/key-scopes.ts';

// The 18 scopes a sandbox key held from the day sandboxes shipped, as a literal. A scope that joins
// TRY_REQUIRED_SCOPES is not in it, so the test below fails until a `-- sandbox-key-backfill` migration names it.
const LAUNCH = new Set([
  'passes:read',
  'passes:write',
  'holders:write',
  'templates:read',
  'templates:write',
  'templates:review',
  'templates:publish',
  'messages:write',
  'scans:read',
  'connections:read',
  'connections:write',
  'webhooks:manage',
  'brand:manage',
  'org:read',
  'org:write',
  'wallet:write',
  'scanning:write',
  'scan-setup:read',
]);

const backfills = readdirSync('migrations')
  .filter((f) => f.endsWith('.sql'))
  .map((f) => readFileSync(`migrations/${f}`, 'utf8'))
  .filter((sql) => sql.startsWith('-- sandbox-key-backfill'));

const drift = backfills.flatMap((sql) =>
  [...(sql.match(/NOT IN \(('[^)]*)\)\)/)?.[1]?.matchAll(/'([^']+)'/g) ?? [])].map((m) => m[1]),
);

describe('the sandbox key scopes a Workbench token needs', () => {
  it('every required scope is one a sandbox key can hold', () => {
    for (const s of TRY_REQUIRED_SCOPES) expect(KEY_SCOPES, s).toContain(s);
  });

  it('a backfill migration asks only for scopes a sandbox key can hold', () => {
    // Its required list is frozen with it: the ceiling is KEY_SCOPES, not equality, so a later scope never fails it.
    const testedBy: string[] = [];
    for (const sql of backfills) {
      const asked = [
        ...(sql.match(/json_each\('(\[[^']*\])'\) r/)?.[1]?.matchAll(/"([^"]+)"/g) ?? []),
      ].map((m) => m[1] as string);
      expect(asked.length).toBeGreaterThan(0);
      for (const s of asked) expect(KEY_SCOPES, s).toContain(s);
      testedBy.push(...asked);
    }
    for (const s of TRY_REQUIRED_SCOPES)
      expect(testedBy, `${s} is tested by no backfill`).toContain(s);
  });

  it('every required scope a launch key lacked is named by a backfill migration', () => {
    // A scope that joins TRY_REQUIRED_SCOPES makes every older sandbox key unusable (409 for good) unless a
    // migration marked `-- sandbox-key-backfill` revokes them first: add one, and name the scope in its drift list.
    for (const s of TRY_REQUIRED_SCOPES) {
      if (!LAUNCH.has(s)) expect(drift, `${s} needs a backfill migration`).toContain(s);
    }
  });
});
