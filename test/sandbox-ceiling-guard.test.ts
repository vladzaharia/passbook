import { beforeAll, describe, expect, it } from 'vitest';
import { SANDBOX_KEY_SCOPES } from '../src/shared/contracts/developer-home.ts';
import { ManualClock } from '../src/worker/platform/clock.ts';
import { first, run } from '../src/worker/platform/db.ts';
import type { AppEnv } from '../src/worker/platform/env.ts';
import { type Fixtures, fixtures, makeApiKey, makeEnv, makeOrg } from './helpers/index.ts';

let env: AppEnv;
let f: Fixtures;
let developerOrg: string;
let standardOrg: string;

beforeAll(async () => {
  env = await makeEnv();
  f = fixtures(env, new ManualClock());
  developerOrg = (await makeOrg(f, { kind: 'developer' })).id;
  standardOrg = (await makeOrg(f)).id;
});

const ceiling = /sandbox ceiling/;

describe('a developer org key holds only the sandbox scopes', () => {
  it('admits a key holding every sandbox scope, in Test', async () => {
    await makeApiKey(f, { orgId: developerOrg, scopes: [...SANDBOX_KEY_SCOPES], mode: 'test' });
  });

  it('refuses an insert holding a scope outside the list, listed before or not', async () => {
    for (const scope of ['api-keys:write', 'nfc:program', 'zapier:hooks', 'not-a-scope'])
      await expect(
        makeApiKey(f, { orgId: developerOrg, scopes: ['passes:read', scope], mode: 'test' }),
      ).rejects.toThrow(ceiling);
  });

  it('answers a Live insert with the Live message, whatever its scopes', async () => {
    for (const scopes of [['passes:read'], ['api-keys:write'], ['not-a-scope']])
      await expect(makeApiKey(f, { orgId: developerOrg, scopes, mode: 'live' })).rejects.toThrow(
        /Live/,
      );
  });

  it('refuses scopes that are not an array of text, on insert and on update', async () => {
    for (const scopes of ['[null]', '[{"a":1}]', '[1]', '{"passes:read":1}', '"passes:read"'])
      await expect(
        run(
          env.DB,
          `INSERT INTO api_keys (id, org_id, name, prefix, key_hash, scopes, mode, created_at, kind, roles)
           VALUES (?, ?, 'k', ?, ?, ?, 'test', 1, 'service', '[]')`,
          [
            `bad-${scopes.length}${scopes[1]}`,
            developerOrg,
            `p${scopes.length}${scopes[1]}`,
            `h${scopes.length}${scopes[1]}`,
            scopes,
          ],
        ),
      ).rejects.toThrow(ceiling);
    const key = await makeApiKey(f, { orgId: developerOrg, scopes: ['passes:read'], mode: 'test' });
    await run(env.DB, 'DROP TRIGGER api_keys_identity_immutable');
    for (const scopes of ['[null]', '[{"a":1}]', '[1]', '{"passes:read":1}'])
      await expect(
        run(env.DB, 'UPDATE api_keys SET scopes = ? WHERE id = ?', [scopes, key.id]),
      ).rejects.toThrow(ceiling);
  });

  it('refuses a change of scopes, and a move into a developer org', async () => {
    const key = await makeApiKey(f, { orgId: developerOrg, scopes: ['passes:read'], mode: 'test' });
    // The identity trigger forbids a scopes change by itself; the ceiling twin is the second line.
    await run(env.DB, 'DROP TRIGGER api_keys_identity_immutable');
    await expect(
      run(env.DB, 'UPDATE api_keys SET scopes = ? WHERE id = ?', [
        JSON.stringify(['passes:read', 'members:write']),
        key.id,
      ]),
    ).rejects.toThrow(ceiling);
    const other = await makeApiKey(f, { orgId: standardOrg, scopes: ['members:write'] });
    await expect(
      run(env.DB, 'UPDATE api_keys SET org_id = ? WHERE id = ?', [developerOrg, other.id]),
    ).rejects.toThrow(ceiling);
  });

  it('still admits other orgs any scope and a developer key an allowed scope change', async () => {
    await makeApiKey(f, { orgId: standardOrg, scopes: ['api-keys:write', 'scanning:admin'] });
    const key = await makeApiKey(f, { orgId: developerOrg, scopes: ['passes:read'], mode: 'test' });
    await run(env.DB, 'DROP TRIGGER api_keys_identity_immutable');
    await run(env.DB, 'UPDATE api_keys SET scopes = ? WHERE id = ?', [
      JSON.stringify(['passes:read', 'passes:write']),
      key.id,
    ]);
    const row = await first<{ scopes: string }>(
      env.DB,
      'SELECT scopes FROM api_keys WHERE id = ?',
      [key.id],
    );
    expect(row?.scopes).toBe('["passes:read","passes:write"]');
  });
});
