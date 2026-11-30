import { describe, expect, it } from 'vitest';
import { makeOrg } from '../../../test/helpers/index.ts';
import { grant } from './authority.ts';
import { db, refusal } from './authority-ext-fixtures.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { tokenMac } from './capability-token.ts';
import { first, run } from './db.ts';
import { type SealRow, sealPart } from './repo-capability-token.ts';

const sealOf = (n: number): SealRow => ({
  kekVersion: n,
  iv: new Uint8Array([n]),
  wrappedDek: new Uint8Array([n]),
  ciphertext: new Uint8Array([n, n]),
});
const sealed = (passId: string) =>
  first<{ org_id: string; kek_version: number }>(
    db,
    'SELECT org_id, kek_version FROM pass_token_seals WHERE pass_id = ?',
    [passId],
  );
const token = async (passId: string) =>
  (await first<{ t: string }>(db, 'SELECT download_token AS t FROM passes WHERE id = ?', [passId]))
    ?.t;

async function setup(label: string) {
  const { s, route, member } = await setupGrant(label);
  const mac = (n: number) => tokenMac(s.f.env, 'pass', `token-${n}-abcdefghijklmnop`);
  await run(db, 'DELETE FROM pass_token_seals WHERE pass_id = ?', [s.pass.id]);
  await run(db, 'UPDATE passes SET download_token = ?, link_generation = 100 WHERE id = ?', [
    await mac(1),
    s.pass.id,
  ]);
  const rotate = async (n: number) => {
    const next = await mac(n);
    const g = grant(route, {
      purpose: 'org_mode.test.seal',
      principal: member(),
      tables: ['passes', 'pass_token_seals'],
    });
    g.update('passes', {
      set: { download_token: next, link_generation: 100 + n },
      where: { id: s.pass.id },
      require: 'one',
    });
    g.include(...sealPart('pass', s.pass.id, next, sealOf(n)));
    return g.commit();
  };
  return { s, mac, rotate };
}

describe('sealPart', () => {
  it('seals, then replaces the tenant’s own copy on a re-seal', async () => {
    const { s, mac, rotate } = await setup('seal-own');
    await rotate(2);
    expect(await sealed(s.pass.id)).toEqual({ org_id: s.org.id, kek_version: 2 });
    await rotate(3);
    expect(await sealed(s.pass.id)).toEqual({ org_id: s.org.id, kek_version: 3 });
    expect(await token(s.pass.id)).toBe(await mac(3));
  });

  it('fails the batch when another tenant holds the key, leaving both rows as they were', async () => {
    const { s, mac, rotate } = await setup('seal-foreign');
    const other = await makeOrg(s.f);
    await run(
      db,
      'INSERT INTO pass_token_seals (pass_id, org_id, kek_version, iv, wrapped_dek, ciphertext) VALUES (?, ?, 9, ?, ?, ?)',
      [s.pass.id, other.id, new Uint8Array([9]), new Uint8Array([9]), new Uint8Array([9])],
    );
    const error = await refusal(rotate(2));
    expect(`${error?.message} ${String(error?.cause)}`).toMatch(
      /UNIQUE constraint failed: pass_token_seals/,
    );
    expect(await sealed(s.pass.id)).toEqual({ org_id: other.id, kek_version: 9 });
    expect(await token(s.pass.id)).toBe(await mac(1));
  });

  it('writes nothing when the row does not hold the token', async () => {
    const { s, route, member } = await setupGrant('seal-stale');
    await run(db, 'DELETE FROM pass_token_seals WHERE pass_id = ?', [s.pass.id]);
    const g = grant(route, {
      purpose: 'org_mode.test.seal',
      principal: member(),
      tables: ['pass_token_seals'],
    });
    g.include(...sealPart('pass', s.pass.id, 'not-the-token', sealOf(4)));
    await g.commit();
    expect(await sealed(s.pass.id)).toBeNull();
  });
});
