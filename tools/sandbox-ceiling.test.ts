import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SANDBOX_KEY_SCOPES } from '../src/shared/contracts/developer-home.ts';

describe('the sandbox ceiling triggers', () => {
  it('the insert and update triggers allow exactly SANDBOX_KEY_SCOPES', () => {
    // The latest migration that defines the triggers.
    const latest = readdirSync('migrations')
      .filter((f) =>
        readFileSync(`migrations/${f}`, 'utf8').includes(
          'CREATE TRIGGER api_keys_developer_scope_ceiling',
        ),
      )
      .sort()
      .at(-1);
    const sql = readFileSync(`migrations/${latest}`, 'utf8');
    const lists = [...sql.matchAll(/s\.value NOT IN \(([^)]*)\)/g)].map((m) =>
      [...(m[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]).sort(),
    );
    // One allowlist for an insert, one for a change of scopes or org.
    expect(lists).toHaveLength(2);
    expect(sql).toContain('CREATE TRIGGER api_keys_developer_scope_ceiling_update');
    for (const l of lists) expect(l).toEqual([...SANDBOX_KEY_SCOPES].sort());
  });
});
