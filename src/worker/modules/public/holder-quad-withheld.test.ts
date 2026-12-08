import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, linkToken, makeUser } from '../../../../test/helpers/index.ts';
import { BundleSchema } from '../../../shared/contracts/index.ts';
import { createApp } from '../../app.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { seedBundlePrincipal } from '../bundles/test-auth-fixtures.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getMyPass } from '../me/service.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { prepareRollingSeed } from '../passes/rolling-keys.ts';
import { voidPass } from '../passes/service.ts';

const ORIGIN = 'https://wallet.test';
const SENTINEL = '[[pb-quad-code]]';
const actor = { type: 'user', id: 'admin-1' } as const;
const fake = fakeAuth(ORIGIN);
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  app = createApp({ stores: fake.stores, clock: kit.clock });
});

const variants = (q: string) => {
  const bare = q.replace(' ', '');
  return [q, bare, `${bare.slice(0, 4)}-${bare.slice(4)}`];
};

async function ownedQ() {
  const user = await makeUser(kit.fx);
  const pass = await kit.pass({ holderEmail: user.primaryEmail });
  const q = (await getMyPass(kit.ctx, user.id, pass.id)).quadCode;
  if (!q) throw new Error('no Q on the active pass');
  return { pass, q: variants(q) };
}

function expectNoQ(body: string, q: string[]) {
  expect(body).not.toContain(SENTINEL);
  expect(body).not.toContain('wl-quad-card');
  for (const v of q) expect(body).not.toContain(v);
}

describe('a withheld pass holds no Q', () => {
  it.each(['void', 'ended'])('rolling pass, %s', async (state) => {
    const { pass, q } = await ownedQ();
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    const plan = await prepareRollingSeed(ctx, await loadKekRing(kit.env), kit.org.id, pass.id);
    await run(
      kit.env.DB,
      `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
       SELECT ?, org_id, mode, ?, ?, ?, ?, ?, ?, 600, 1 FROM passes WHERE id = ?`,
      [
        pass.id,
        plan.envelope.kekVersion,
        plan.envelope.iv,
        plan.envelope.wrappedDek,
        plan.envelope.ciphertext,
        plan.keyVersion,
        plan.handleRef,
        pass.id,
      ],
    );
    if (state === 'void') await voidPass(jobCtxOf(kit), actor, pass.id, null);
    else
      await run(
        kit.env.DB,
        `UPDATE pass_versions SET pass_json = json_set(pass_json, '$.expirationDate', '2020-01-01T00:00:00Z') WHERE pass_id = ?`,
        [pass.id],
      );
    const res = await app.request(`${ORIGIN}/p/${await linkToken(kit.env, pass)}`, {}, kit.env);
    expectNoQ(await res.text(), q);
  });

  it('bundle page with a withheld member', async () => {
    const live = await ownedQ();
    const gone = await ownedQ();
    const headers = fake.admin();
    await seedBundlePrincipal(kit, fake, headers);
    const made = await app.request(
      `${ORIGIN}/api/v1/bundles`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          orgId: kit.org.id,
          name: 'Trip',
          passIds: [live.pass.id, gone.pass.id],
        }),
      },
      kit.env,
    );
    const token = BundleSchema.parse(await made.json()).url?.split('/b/')[1] ?? '';
    await voidPass(jobCtxOf(kit), actor, gone.pass.id, null);
    const res = await app.request(`${ORIGIN}/b/${token}`, {}, kit.env);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain(SENTINEL);
    for (const v of gone.q) expect(body).not.toContain(v);
    const memberToken = await linkToken(kit.env, gone.pass);
    const member = await app.request(`${ORIGIN}/b/${token}/${memberToken}`, {}, kit.env);
    expectNoQ(await member.text(), gone.q);
  });
});
