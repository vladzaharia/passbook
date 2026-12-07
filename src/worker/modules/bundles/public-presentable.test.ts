import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { BundleSchema } from '../../../shared/contracts/index.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { createPassRow } from '../passes/create.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { bundleForToken } from './public-service.ts';
import { seedBundlePrincipal } from './test-auth-fixtures.ts';
import { bundleWalletLocation } from './wallet-links.ts';

const ORIGIN = 'https://wallet.test';
const fake = fakeAuth(ORIGIN);
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  app = createApp({ stores: fake.stores, clock: kit.clock });
});

const makePass = () =>
  createPassRow(jobCtxOf(kit), {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: kit.template.version,
    input: { memberName: 'Presentable' },
    source: 'manual',
    execution: { kind: 'system' },
    mode: 'live',
    actor: { type: 'system', id: null },
  });

async function bundleWith(count: number) {
  const passes = [];
  for (let i = 0; i < count; i++) passes.push(await makePass());
  const headers = fake.admin({ mode: 'live' });
  await seedBundlePrincipal(kit, fake, headers);
  const res = await app.request(
    `${ORIGIN}/api/v1/bundles`,
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ orgId: kit.org.id, name: 'Trip', passIds: passes.map((p) => p.id) }),
    },
    kit.env,
  );
  const bundle = BundleSchema.parse(await res.json());
  return { passes, token: bundle.url?.split('/b/')[1] ?? '' };
}

const get = (path: string) => app.request(`${ORIGIN}${path}`, {}, kit.env);
const downloads = async (passId: string) =>
  (
    await all(
      kit.env.DB,
      "SELECT 1 FROM pass_events WHERE pass_id = ? AND kind = 'bundle.downloaded'",
      [passId],
    )
  ).length;
const patchJson = (passId: string, patch: Record<string, unknown>) =>
  run(
    kit.env.DB,
    'UPDATE pass_versions SET pass_json = json_patch(COALESCE(pass_json, ?), ?) WHERE pass_id = ?',
    ['{}', JSON.stringify(patch), passId],
  );

const ends: [string, (id: string) => Promise<unknown>][] = [
  ['voided', (id) => patchJson(id, { voided: true })],
  ['past its expiration date', (id) => patchJson(id, { expirationDate: '2000-01-01T00:00:00Z' })],
  ['removed', (id) => run(kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [id])],
];

describe.each(ends)('a bundle member that is %s', (_name, end) => {
  it('is refused as a single file and has its wallet link refused', async () => {
    const { passes, token } = await bundleWith(1);
    const id = passes[0]?.id ?? '';
    expect((await get(`/b/${token}/${id}/pass.pkpass`)).status).toBe(200);
    await end(id);
    await expectProblem(await get(`/b/${token}/${id}/pass.pkpass`), 404, 'LINK_NOT_FOUND');
    await expect(
      bundleWalletLocation(jobCtxOf(kit), await bundleForToken(jobCtxOf(kit), token), id, 'google'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('is left out of the .pkpasses, which is empty when nothing is left', async () => {
    const { passes, token } = await bundleWith(2);
    const [gone, kept] = passes;
    await end(gone?.id ?? '');
    const res = await get(`/b/${token}/passes.pkpasses`);
    expect(res.status).toBe(200);
    const text = new TextDecoder('latin1').decode(new Uint8Array(await res.arrayBuffer()));
    expect(text).toContain(`${kept?.id}.pkpass`);
    expect(text).not.toContain(`${gone?.id}.pkpass`);
    expect(await downloads(gone?.id ?? '')).toBe(0);
    await end(kept?.id ?? '');
    await expectProblem(await get(`/b/${token}/passes.pkpasses`), 404, 'BUNDLE_EMPTY');
  });
});
