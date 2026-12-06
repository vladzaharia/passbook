// A platform key reads and acts on no statement of a personal org, and cannot tell it from an unknown one.
import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeUser } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { run } from '../../platform/db.ts';
import { codeOf } from './statement-collect-test-fixtures.ts';
import {
  fake,
  get,
  type Kit,
  kit,
  post,
  ratedStatement,
  root,
  sUrl,
} from './statement-test-fixtures.ts';

let k: Kit;
let personalSid = '';
let ordinarySid = '';
let personalOrgId = '';
beforeAll(async () => {
  k = await kit();
  const personal = await ratedStatement(k);
  const ordinary = await ratedStatement(k);
  personalSid = personal.sid;
  ordinarySid = ordinary.sid;
  personalOrgId = personal.orgId;
  const owner = await makeUser(fixtures(k.rk.kit.env, k.rk.kit.clock));
  await withoutTrigger(k.rk.kit.env.DB, 'orgs_personal_fixed', () =>
    run(k.rk.kit.env.DB, 'UPDATE orgs SET personal_user_id = ?1 WHERE id = ?2', [
      owner.id,
      personal.orgId,
    ]),
  );
}, 60_000);

const key = () => fake.platformKey({ scopes: ['platform:billing', 'platform:billing.money'] });
const strip = ({ instance: _i, requestId: _r, ...rest }: Record<string, unknown>) => rest;
const same = async (a: Response, b: Response) => {
  expect(a.status).toBe(404);
  expect(await codeOf(a.clone())).toBe('STATEMENT_NOT_FOUND');
  expect(b.status).toBe(a.status);
  expect(strip((await a.json()) as Record<string, unknown>)).toEqual(
    strip((await b.json()) as Record<string, unknown>),
  );
};

describe('statements of a personal org, by a key', () => {
  it('answers detail as for an unknown statement', async () => {
    await same(
      await get(k, sUrl(personalSid), key()),
      await get(k, sUrl('no-such-statement'), key()),
    );
  });

  it.each([
    ['/void', { revision: 1, reason: 'duplicate' }],
    ['/mark-failed', { revision: 1, failedOn: '2028-01-01', reason: 'declined' }],
  ])('answers %s as for an unknown statement', async (path, body) => {
    await same(
      await post(k, sUrl(personalSid, path), key(), body),
      await post(k, sUrl('no-such-statement', path), key(), body),
    );
  });

  it('drops them from the list for a key and keeps them for a platform admin', async () => {
    const ids = async (headers: Record<string, string>) =>
      (
        (await (await get(k, '/api/v1/platform/billing/statements?limit=100', headers)).json()) as {
          items: { id: string }[];
        }
      ).items.map((i) => i.id);
    expect(await ids(key())).toEqual(expect.arrayContaining([ordinarySid]));
    expect(await ids(key())).not.toContain(personalSid);
    expect(await ids(await root(k))).toEqual(expect.arrayContaining([personalSid, ordinarySid]));
    expect((await get(k, sUrl(personalSid), await root(k))).status).toBe(200);
  });
});

describe('credits of a personal org, by a key', () => {
  const creditsUrl = (orgId: string, tail = '') =>
    `/api/v1/platform/orgs/${orgId}/billing/credits${tail}`;
  it('answers the list as for an unknown org', async () => {
    const a = await get(k, creditsUrl(personalOrgId), key());
    const b = await get(k, creditsUrl('no-such-org'), key());
    expect(a.status).toBe(404);
    expect(b.status).toBe(a.status);
    expect(await codeOf(a.clone())).toBe(await codeOf(b.clone()));
  });

  it('answers revoke as for an unknown org', async () => {
    const body = { reason: 'duplicate' };
    const a = await post(k, creditsUrl(personalOrgId, '/c1/revoke'), key(), body);
    const b = await post(k, creditsUrl('no-such-org', '/c1/revoke'), key(), body);
    expect(a.status).toBe(b.status);
    expect(await codeOf(a.clone())).toBe(await codeOf(b.clone()));
  });
});
