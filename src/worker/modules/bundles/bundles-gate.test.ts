import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { createPassRow } from '../passes/create.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { seedBundlePrincipal } from './test-auth-fixtures.ts';

const ORIGIN = 'https://wallet.test';
const fake = fakeAuth(ORIGIN);
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  app = createApp({ stores: fake.stores, clock: kit.clock });
});

const setBundles = (value: 0 | 1) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'bundles', ?, 1)`,
    [kit.org.id, JSON.stringify(value)],
  );

const makePass = (mode: 'live' | 'test') =>
  createPassRow(jobCtxOf(kit), {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: kit.template.version,
    input: { memberName: 'Gate' },
    source: 'manual',
    execution: { kind: 'system' },
    mode,
    actor: { type: 'system', id: null },
  });

type Headers = Record<string, string>;
const call = async (method: string, path: string, headers: Headers, body?: unknown) => {
  await seedBundlePrincipal(kit, fake, headers);
  return app.request(
    `${ORIGIN}/api/v1${path}`,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    kit.env,
  );
};
const create = async (mode: 'live' | 'test') => {
  const pass = await makePass(mode);
  return call('POST', '/bundles', fake.admin({ mode }), {
    orgId: kit.org.id,
    name: 'Gate',
    passIds: [pass.id],
  });
};

describe('bundle create needs bundles', () => {
  it('a plan with it creates in Live', async () => {
    await setBundles(1);
    expect((await create('live')).status).toBe(201);
  });

  it('Admit One in Live is refused and writes nothing', async () => {
    await setBundles(0);
    const before = await all(kit.env.DB, 'SELECT id FROM bundles WHERE org_id = ?', [kit.org.id]);
    const res = await create('live');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'FEATURE_NOT_INCLUDED' });
    const after = await all(kit.env.DB, 'SELECT id FROM bundles WHERE org_id = ?', [kit.org.id]);
    expect(after).toHaveLength(before.length);
  });

  it('Admit One in Test is waived', async () => {
    await setBundles(0);
    expect((await create('test')).status).toBe(201);
  });

  it('existing bundles keep working after a downgrade', async () => {
    await setBundles(1);
    const made = (await (await create('live')).json()) as { id: string };
    await setBundles(0);
    expect((await call('GET', `/bundles/${made.id}`, fake.admin())).status).toBe(200);
    expect((await call('POST', `/bundles/${made.id}/rotate-link`, fake.admin(), {})).status).toBe(
      200,
    );
    expect((await call('DELETE', `/bundles/${made.id}`, fake.admin())).status).toBe(200);
  });
});
