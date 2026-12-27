import { expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { CarrierStockSchema } from '../../../shared/contracts/carriers.ts';
import { MODE_HEADER } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { tagFixture } from '../nfc/tags-test-fixtures.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { commission, handoff, issue } from './service.ts';

async function setup() {
  const f = await tagFixture({ releases: true });
  const { kit } = f;
  const { ctx } = kit;
  const db = ctx.env.DB;
  const tenant = await f.org();
  const orgId = tenant.org.id;
  const app = createApp({ stores: (env) => createAuthStores(env, kit.clock), clock: kit.clock });
  const admin = await makeUser(kit.fx);
  await grantKitMembership(kit, orgId, admin.id, ['org_admin']);
  const session = await makeSession(kit.fx, {
    userId: admin.id,
    roles: ['user'],
    authTime: kit.clock.now(),
  });
  const owner = await profileOwner(ctx);
  await run(
    db,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [owner.owner.primary_email, owner.owner.id, kit.clock.now()],
  );
  const pass = await kit.pass({ orgId, mode: 'test', holderEmail: owner.owner.primary_email });
  const settings = { expectedUserId: owner.owner.id };
  await enrollTestProfile(ctx, owner.principal, pass.id, { ...settings, optIn: true });
  const linked = await linkBeneficiary(
    ctx,
    owner.principal,
    pass.id,
    {
      ...settings,
      mode: 'test',
      ownerGeneration: pass.ownerGeneration,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const get = (id = pass.id, headers = session.headers, mode = 'test', cursor?: string) =>
    app.request(
      `https://wallet.test/api/v1/nfc/orgs/${orgId}/carriers/stock/${id}${cursor ? `?cursor=${cursor}` : ''}`,
      { headers: { ...headers, [MODE_HEADER]: mode } },
      kit.env,
    );
  const operator = await tenant.authority('test');
  const add = async (hint: string, condition: 'verified_stock' | 'unknown' = 'verified_stock') => {
    const tagId = ctx.ids.id();
    await run(
      db,
      "INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at) VALUES (?,?,'test',?,'uid',?,?)",
      [tagId, orgId, hint.toLowerCase().padEnd(64, '0'), hint, ctx.clock.now()],
    );
    return commission(ctx, operator, { tagId, lotId: ctx.ids.id(), condition });
  };
  return { f, kit, ctx, tenant, orgId, owner, pass, get, linked, add, operator, db, session };
}

it('lists only commissioned Test stock and active seats for an authorized pass', async () => {
  const { get, add, linked, owner, ctx, pass, operator } = await setup();
  const empty = await get();
  expect(empty.status, await empty.clone().text()).toBe(200);
  expect(empty.headers.get('cache-control')).toContain('no-store');
  expect(await empty.json()).toEqual({
    cards: [],
    nextCursor: null,
    anonymous: false,
    beneficiaries: [{ slot: 'self', relationshipId: linked.relationshipId }],
  });
  const item = await add('ABCD');
  await add('BCDE', 'unknown');
  const data = CarrierStockSchema.parse(await (await get()).json());
  expect(data.cards).toEqual([
    {
      carrierId: item.carrierId,
      expectedGeneration: 0,
      profile: 'basic',
      hint: 'ABCD',
      label: null,
    },
  ]);
  expect(JSON.stringify(data)).not.toContain(owner.owner.primary_email);
  await handoff(ctx, operator, {
    carrierId: item.carrierId,
    expectedGeneration: 0,
    passId: pass.id,
    relationshipId: linked.relationshipId,
  });
  expect(await (await get()).json()).toMatchObject({ cards: [] });
});

it('excludes a wrong role, a foreign pass, Live and stale sessions', async () => {
  const { f, kit, orgId, tenant, pass, get, session } = await setup();
  expect((await get(pass.id, tenant.headers)).status).toBe(403);
  expect((await get(pass.id, session.headers, 'live')).status).toBe(403);
  const foreign = await f.org();
  const other = await kit.pass({ orgId: foreign.org.id, mode: 'test' });
  expect((await get(other.id)).status).toBe(404);
  const anonymous = await kit.pass({ orgId, mode: 'test' });
  expect(await (await get(anonymous.id)).json()).toMatchObject({
    anonymous: true,
    beneficiaries: [],
  });
  kit.clock.advance(15 * 60_000);
  expect(await (await get()).json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
});

it('reserves a generation once against racing handoffs and direct issue until expiry', async () => {
  const { get, pass, kit, ctx, operator, add, linked, orgId, db } = await setup();
  const { carrierId } = await add('A001');
  const target = { carrierId, expectedGeneration: 0 };
  const create = () =>
    handoff(ctx, operator, { ...target, passId: pass.id, relationshipId: linked.relationshipId });
  const anonymous = await kit.pass({ orgId, mode: 'test' });
  const lend = () =>
    issue(ctx, operator, {
      ...target,
      passId: anonymous.id,
      kind: 'loan',
      expiresAt: ctx.clock.now() + 60000,
    });
  const results = await Promise.allSettled([create(), create()]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  await expect(lend()).rejects.toMatchObject({ status: 409 });
  expect(await (await get()).json()).toMatchObject({ cards: [] });
  expect(
    await first(db, 'SELECT COUNT(*) n FROM carrier_handoffs WHERE carrier_id=?', [carrierId]),
  ).toEqual({ n: 1 });
  kit.clock.advance(15 * 60_000);
  expect(await lend()).toMatchObject({ generation: 1 });
  await expect(create()).rejects.toMatchObject({ status: 404 });
});
