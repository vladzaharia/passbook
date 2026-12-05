import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makePass, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { setupVoidKit } from './connection-void-test-fixtures.ts';
import { getPass } from './repo-read-pass.ts';
import { setupTenantTestAuth, type TenantTestAuth } from './tenant-test-fixtures.ts';

let v: Awaited<ReturnType<typeof setupVoidKit>>;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  v = await setupVoidKit();
  auth = await setupTenantTestAuth(v.kit, [v.kit.org.id]);
  app = createApp({ stores: auth.stores, clock: v.kit.clock });
});

let refs = 0;
const bulk = async (
  body: object,
  scopes: NonNullable<NonNullable<Parameters<TenantTestAuth['apiKey']>[0]>['scopes']> = [
    'passes:write',
  ],
  orgId: string | null = v.kit.org.id,
  extra: Record<string, string> = {},
) => {
  const headers = await auth.apiKey({ orgId, scopes });
  return app.request(
    'https://wallet.test/api/v1/passes/bulk',
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', ...extra },
      body: JSON.stringify(body),
    },
    v.kit.env,
  );
};

const voided = async () => {
  const c = await v.connection();
  const id = await v.connectionPass(c, `r${++refs}`);
  await v.markMissing(id, 'void');
  return { c, id };
};

describe('POST /passes/bulk unvoid', () => {
  it('a passes:write key restores voided passes by id', async () => {
    const { id } = await voided();
    const res = await bulk({ action: 'unvoid', ids: [id] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ done: 1, skipped: [] });
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
  });

  it('a passes:read key is refused', async () => {
    const { id } = await voided();
    expect((await bulk({ action: 'unvoid', ids: [id] }, ['passes:read'])).status).toBe(403);
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('voided');
  });

  it('voidedBy without connectionId answers 422 VOIDED_BY_NEEDS_CONNECTION', async () => {
    const res = await bulk({
      action: 'unvoid',
      selection: { filter: { voidedBy: 'connection' }, expectCount: 1 },
    });
    await expectProblem(res, 422, 'VOIDED_BY_NEEDS_CONNECTION');
  });

  it('voidedSince without voidedBy answers 422', async () => {
    const { c } = await voided();
    const res = await bulk({
      action: 'unvoid',
      selection: { filter: { connectionId: c, status: 'voided', voidedSince: 1 }, expectCount: 1 },
    });
    await expectProblem(res, 422, 'VALIDATION');
  });

  it('the list answers 422 for voidedSince without voidedBy and for an empty voidedSince', async () => {
    const { c } = await voided();
    const headers = await auth.apiKey({ orgId: v.kit.org.id, scopes: ['passes:read'] });
    const list = (query: string) =>
      app.request(`https://wallet.test/api/v1/passes?${query}`, { headers }, v.kit.env);
    await expectProblem(await list(`connectionId=${c}&voidedSince=1`), 422, 'VALIDATION');
    await expectProblem(
      await list(`connectionId=${c}&voidedBy=connection&voidedSince=`),
      422,
      'VALIDATION',
    );
    expect((await list(`connectionId=${c}&voidedBy=connection&voidedSince=1`)).status).toBe(200);
  });

  it('ignores an Idempotency-Key: no key row, and the same request runs again', async () => {
    const { id } = await voided();
    const keyed = () =>
      bulk({ action: 'unvoid', ids: [id] }, ['passes:write'], v.kit.org.id, {
        'idempotency-key': 'unvoid-key-1',
      });
    expect(await (await keyed()).json()).toEqual({ done: 1, skipped: [] });
    await run(v.kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [id]);
    expect(await (await keyed()).json()).toEqual({ done: 1, skipped: [] });
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
    expect(
      (
        await first<{ n: number }>(
          v.kit.env.DB,
          "SELECT COUNT(*) n FROM idempotency_keys WHERE key LIKE '%unvoid-key-1'",
          [],
        )
      )?.n,
    ).toBe(0);
  });

  it('a voidedBy selection restores the connection voids and leaves person voids', async () => {
    const { c, id } = await voided();
    const flagged = await v.connectionPass(c, 'flagged');
    await v.markMissing(flagged, 'flag');
    await run(v.kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [flagged]);
    const res = await bulk({
      action: 'unvoid',
      selection: { filter: { connectionId: c, voidedBy: 'connection' }, expectCount: 1 },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ done: 1, skipped: [] });
    expect((await getPass(v.kit.env.DB, id))?.status).toBe('active');
    expect((await getPass(v.kit.env.DB, flagged))?.status).toBe('voided');
  });

  it('another org pass id answers 404 PASS_NOT_FOUND', async () => {
    const other = await makeOrg(v.kit.fx, { name: 'Other' });
    const theirs = await makePass(v.kit.fx, { orgId: other.id, template: v.kit.template });
    await expectProblem(await bulk({ action: 'unvoid', ids: [theirs.id] }), 404, 'PASS_NOT_FOUND');
  });

  it('a platform key answers a personal org pass like an unknown one', async () => {
    const owner = await makeUser(v.kit.fx);
    const personal = await makeOrg(v.kit.fx, { personalUserId: owner.id });
    const pass = await makePass(v.kit.fx, {
      orgId: personal.id,
      template: v.kit.template,
      persist: false,
    });
    const res = await bulk({ action: 'unvoid', ids: [pass.id] }, ['passes:write'], null);
    const unknown = await bulk({ action: 'unvoid', ids: ['no-such-pass'] }, ['passes:write'], null);
    expect(res.status).toBe(unknown.status);
    expect(res.status).toBe(404);
  });

  it('a suspended org is refused as void is', async () => {
    const { id } = await voided();
    const other = await v.kit.pass({});
    const headers = await auth.apiKey({ orgId: v.kit.org.id, scopes: ['passes:write'] });
    const send = (body: object) =>
      app.request(
        'https://wallet.test/api/v1/passes/bulk',
        {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        v.kit.env,
      );
    await run(v.kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [v.kit.org.id]);
    try {
      const unvoidRes = await send({ action: 'unvoid', ids: [id] });
      const voidRes = await send({ action: 'void', ids: [other.id] });
      expect(unvoidRes.status).toBe(voidRes.status);
      expect(unvoidRes.status).toBeGreaterThanOrEqual(400);
    } finally {
      await run(v.kit.env.DB, "UPDATE orgs SET status = 'active' WHERE id = ?", [v.kit.org.id]);
    }
  });
});
