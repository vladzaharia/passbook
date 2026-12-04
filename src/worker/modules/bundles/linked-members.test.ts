import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, makeScanStaff } from '../../../../test/helpers/index.ts';
import { BundleSchema } from '../../../shared/contracts/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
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

const makePass = () =>
  createPassRow(jobCtxOf(kit), {
    orgId: kit.org.id,
    templateId: kit.template.id,
    templateVersion: kit.template.version,
    input: { memberName: 'Linked Member' },
    source: 'manual',
    execution: { kind: 'system' },
    mode: 'live',
    actor: { type: 'system', id: null },
  });

/** A bundle of two passes, the first of which is a linked staff badge. */
async function bundleWithLinked() {
  const passes = [await makePass(), await makePass()];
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
  const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
  await run(
    kit.env.DB,
    `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
     VALUES (?, ?, ?, ?, 'live', NULL, ?)`,
    [kit.fx.ids.id(), kit.org.id, staff.id, passes[0]?.id, kit.clock.now()],
  );
  return { passes, token: bundle.url?.split('/b/')[1] ?? '' };
}
const get = (path: string) => app.request(`${ORIGIN}${path}`, {}, kit.env);

describe('M1 a linked member stays out of the bundle link', () => {
  it('refuses the member file and leaves the other member', async () => {
    const { passes, token } = await bundleWithLinked();
    await expectProblem(
      await get(`/b/${token}/${passes[0]?.id}/pass.pkpass`),
      404,
      'LINK_NOT_FOUND',
    );
    expect((await get(`/b/${token}/${passes[1]?.id}/pass.pkpass`)).status).toBe(200);
  });

  it('leaves the linked member out of the archive', async () => {
    const { passes, token } = await bundleWithLinked();
    const res = await get(`/b/${token}/passes.pkpasses`);
    const text = new TextDecoder('latin1').decode(new Uint8Array(await res.arrayBuffer()));
    expect(text).not.toContain(`${passes[0]?.id}.pkpass`);
    expect(text).toContain(`${passes[1]?.id}.pkpass`);
  });
});
