import { expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import {
  AssignedCarrierSchema,
  CarrierStockSchema,
  CommissionedSchema,
  HandoffResultSchema,
  HolderCardsSchema,
} from '../../../shared/contracts/carriers.ts';
import { MODE_HEADER } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { tagFixture } from '../nfc/tags-test-fixtures.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { profileHttp } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { claim, handoff, issue } from './service.ts';
import { preparePrivateStock } from './stock-test-fixtures.ts';

vi.mock(
  '../nfc/ntag424/originality.ts',
  () => import('../nfc/program-originality-test-fixtures.ts'),
);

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
  const owner = await profileHttp(ctx);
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
  const post = async (suffix: '' | '/handoffs', body: unknown) =>
    app.request(
      `https://wallet.test/api/v1/nfc/orgs/${orgId}/carriers${suffix}`,
      {
        method: 'POST',
        headers: { ...session.headers, [MODE_HEADER]: 'test', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      kit.env,
    );
  const add = async (hint: string, condition: 'verified_stock' | 'unknown' = 'verified_stock') => {
    const tagId = ctx.ids.id();
    await run(
      db,
      "INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at) VALUES (?,?,'test',?,'uid',?,?)",
      [tagId, orgId, hint.toLowerCase().padEnd(64, '0'), hint, ctx.clock.now()],
    );
    const input = { tagId, lotId: ctx.ids.id(), condition };
    const response = await post('', input);
    expect(response.status, await response.clone().text()).toBe(200);
    const card = CommissionedSchema.parse(await response.json());
    expect((await post('', input)).status).toBe(409);
    return card;
  };
  return { f, kit, ctx, tenant, orgId, owner, pass, get, linked, add, operator, db, session, post };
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

it('claims a Basic and a locally prepared TrueTag through the signed-in holder routes', async () => {
  const { get, pass, kit, ctx, post, add, linked, orgId, owner } = await setup();
  await add('A002');
  const prepared = await preparePrivateStock(kit, orgId);
  await prepared.complete();
  const stock = await prepared.publish();
  expect(stock).toMatchObject({ generation: 0, state: 'commissioned' });
  await expect(prepared.publish()).rejects.toThrow();
  await prepared.verify();
  const { cards } = CarrierStockSchema.parse(await (await get()).json());
  expect(cards.map((c) => c.profile).sort()).toEqual(['basic', 'sun']);
  const endpoint = `${owner.url}/passes/${pass.id}`;
  const headers = {
    ...owner.headers,
    'x-passbook-account': owner.owner.id,
    'content-type': 'application/json',
    origin: 'https://wallet.test',
  };
  for (const { carrierId, expectedGeneration } of cards) {
    const handoffResponse = await post('/handoffs', {
      carrierId,
      expectedGeneration,
      passId: pass.id,
      relationshipId: linked.relationshipId,
    });
    expect(handoffResponse.status).toBe(200);
    expect(handoffResponse.headers.get('cache-control')).toContain('no-store');
    const invite = HandoffResultSchema.parse(await handoffResponse.json());
    const res = await owner.app.request(
      `${endpoint}/carriers`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ expectedUserId: owner.owner.id, handoff: invite.handoff }),
      },
      ctx.env,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect(AssignedCarrierSchema.parse(await res.json()).generation).toBe(1);
  }
  const list = await owner.app.request(`${endpoint}/cards`, { headers }, ctx.env);
  const holder = HolderCardsSchema.parse(await list.json());
  expect(holder.cards.map((c) => c.profile).sort()).toEqual(['basic', 'sun']);
  expect(await (await get()).json()).toMatchObject({ cards: [] });
});

it('refuses unfinished, foreign and expired issuer programs without importing a card', async () => {
  const { kit, orgId, get, f } = await setup();
  const prepared = await preparePrivateStock(kit, orgId);
  await expect(prepared.publish()).rejects.toThrow();
  await prepared.complete();
  const foreign = await f.org();
  await expect(
    prepared.publish({ ...prepared.authority, orgId: foreign.org.id }),
  ).rejects.toThrow();
  await expect(prepared.publish({ ...prepared.authority, mode: 'live' })).rejects.toThrow();
  await expect(
    prepared.publish({ ...prepared.authority, capability: 'passes:operate' }),
  ).rejects.toThrow();
  await expect(
    prepared.publish({ ...prepared.authority, userId: foreign.operator.id }),
  ).rejects.toThrow();
  kit.clock.advance(300_000);
  await expect(prepared.publish()).rejects.toThrow();
  expect(await (await get()).json()).toMatchObject({ cards: [] });
});

it('keeps station evidence outside custody and blocks a retired key or superseded program', async () => {
  const { kit, orgId, get, db, ctx, linked, pass, operator } = await setup();
  const recorded = await preparePrivateStock(kit, orgId);
  await recorded.complete();
  await recorded.qualify();
  await expect(recorded.publish()).rejects.toThrow();
  const superseded = await preparePrivateStock(kit, orgId);
  await superseded.complete();
  const published = await superseded.publish();
  expect(((await (await get()).json()) as { cards: unknown[] }).cards).toHaveLength(1);
  await run(
    db,
    `INSERT INTO carrier_programs (id,issuer_ref,prior_job_id,lot_ref,station_ref,operator_ref,target_ref,
    keyset_ref,key_version,slug,lease_digest,expires_at,test_stock)
    SELECT ?,issuer_ref,id,lot_ref,station_ref,operator_ref,target_ref,keyset_ref,key_version+1,slug,lease_digest,
    expires_at,test_stock FROM carrier_programs WHERE id=?`,
    [ctx.ids.id(), superseded.station.job],
  );
  await expect(
    handoff(ctx, operator, {
      carrierId: published.carrierId,
      expectedGeneration: 0,
      passId: pass.id,
      relationshipId: linked.relationshipId,
    }),
  ).rejects.toThrow();
  const retired = await preparePrivateStock(kit, orgId);
  await retired.complete();
  await run(db, 'UPDATE nfc_tag_keysets SET disabled_at=? WHERE id=?', [
    ctx.clock.now(),
    retired.keyset.id,
  ]);
  await expect(retired.publish()).rejects.toThrow();
  expect(await (await get()).json()).toMatchObject({ cards: [] });
});

it('withdraws a spare after key disablement, including an outstanding handoff', async () => {
  const { kit, ctx, pass, orgId, get, db, operator, linked, owner } = await setup();
  const prepared = await preparePrivateStock(kit, orgId);
  await prepared.complete();
  const stock = await prepared.publish();
  const target = {
    carrierId: stock.carrierId,
    expectedGeneration: 0,
    passId: pass.id,
    relationshipId: linked.relationshipId,
  };
  const invite = await handoff(ctx, operator, target);
  await run(db, 'UPDATE nfc_tag_keysets SET disabled_at=? WHERE id=?', [
    ctx.clock.now(),
    prepared.keyset.id,
  ]);
  await expect(
    claim(ctx, owner.principal, pass.id, {
      expectedUserId: owner.owner.id,
      handoff: invite.handoff,
    }),
  ).rejects.toThrow();
  expect(
    await first(db, 'SELECT used_at FROM carrier_handoffs WHERE carrier_id=?', [stock.carrierId]),
  ).toEqual({ used_at: null });
  expect(await (await get()).json()).toMatchObject({ cards: [] });
  kit.clock.advance(15 * 60_000);
  await expect(handoff(ctx, operator, target)).rejects.toThrow();
});
