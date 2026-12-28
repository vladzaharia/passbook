import { expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { CommissionedSchema, CommissionSchema } from '../../../shared/contracts/carriers.ts';
import { MODE_HEADER } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { tagFixture } from '../nfc/tags-test-fixtures.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';

async function setup(enabled = true) {
  const f = await tagFixture();
  const { kit } = f;
  const tenant = await f.org({ enabled });
  const orgId = tenant.org.id;
  const db = kit.env.DB;
  const admin = await makeUser(kit.fx);
  await grantKitMembership(kit, orgId, admin.id, ['org_admin']);
  const session = await makeSession(kit.fx, { userId: admin.id });
  const app = createApp({ stores: (env) => createAuthStores(env, kit.clock), clock: kit.clock });
  const input = {
    blank: { uid: '04A2240BFF6E80' },
    lotId: kit.ctx.ids.id(),
    condition: 'verified_stock',
  };
  const post = (body: unknown = input, headers = session.headers, mode = 'test') =>
    app.request(
      `https://wallet.test/api/v1/nfc/orgs/${orgId}/carriers`,
      {
        method: 'POST',
        headers: { ...headers, [MODE_HEADER]: mode, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      kit.env,
    );
  return { admin, db, input, kit, orgId, post, session, tenant };
}

it('commissions the first blank without a pass and rejects a duplicate in another lot', async () => {
  const { admin, db, input, kit, orgId, post } = await setup();
  const { ref, hint } = await tagRef(kit.env, orgId, 'test', input.blank.uid);
  const response = await post();
  expect(response.status, await response.clone().text()).toBe(200);
  const receipt = CommissionedSchema.parse(await response.json());
  expect(receipt).toEqual({
    carrierId: expect.any(String),
    state: 'commissioned',
    generation: 0,
    hint,
  });
  const duplicate = await post({
    ...input,
    blank: { uid: input.blank.uid.toLowerCase() },
    lotId: kit.ctx.ids.id(),
  });
  expect(duplicate.status).toBe(409);
  const tags = await all(db, 'SELECT * FROM nfc_tags WHERE org_id=?', [orgId]);
  expect(tags).toEqual([
    expect.objectContaining({ mode: 'test', system: 'uid', tag_ref: ref, hint }),
  ]);
  const stock = await all<{ tag_id: string }>(
    db,
    `SELECT c.id, c.profile, c.lot_id, c.inventory_ref, e.tag_id, e.state
    FROM carriers c JOIN carrier_environments e ON e.carrier_id=c.id WHERE c.org_id=?`,
    [orgId],
  );
  expect(stock).toEqual([
    {
      id: receipt.carrierId,
      profile: 'basic',
      lot_id: input.lotId,
      inventory_ref: ref,
      tag_id: expect.any(String),
      state: 'commissioned',
    },
  ]);
  const audit = await all(
    db,
    "SELECT actor_id, target_id, detail FROM audit_log WHERE org_id=? AND action='tag.commissioned'",
    [orgId],
  );
  expect(audit).toEqual([
    expect.objectContaining({ actor_id: admin.id, target_id: stock[0]?.tag_id }),
  ]);
  expect(JSON.stringify({ receipt, tags, stock, audit }).toLowerCase()).not.toContain(
    input.blank.uid.toLowerCase(),
  );
  expect(
    await first(db, 'SELECT id FROM tag_bindings WHERE tag_id=?', [stock[0]?.tag_id ?? '']),
  ).toBeNull();
  expect(
    await first(db, 'SELECT id FROM carrier_assignments WHERE carrier_id=?', [receipt.carrierId]),
  ).toBeNull();
});

it('refuses an existing unbound tag, even with a vacant inventory slot', async () => {
  const { db, input, kit, orgId, post } = await setup();
  const { ref, hint } = await tagRef(kit.env, orgId, 'test', input.blank.uid);
  await run(
    db,
    "INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at) VALUES (?,?,'test',?,'uid',?,1)",
    [kit.ctx.ids.id(), orgId, ref, hint],
  );
  expect((await post()).status).toBe(409);
  expect(await first(db, 'SELECT id FROM carriers WHERE org_id=?', [orgId])).toBeNull();
  expect(
    await first(db, "SELECT id FROM audit_log WHERE org_id=? AND action='tag.commissioned'", [
      orgId,
    ]),
  ).toBeNull();
});

it('requires a fresh Test OIDC administrator and refuses a pass operator', async () => {
  const { admin, db, input, kit, orgId, post, session, tenant } = await setup();
  expect((await post(input, session.headers, 'live')).status).toBe(403);
  expect((await post(input, tenant.headers)).status).toBe(403);
  const other = await makeSession(kit.fx, { userId: admin.id, amr: 'magic_link' });
  expect((await post(input, other.headers)).ok).toBe(false);
  const stale = await makeSession(kit.fx, {
    userId: admin.id,
    authTime: kit.clock.now() - 86_400_000,
  });
  expect((await post(input, stale.headers)).ok).toBe(false);
  expect(await first(db, 'SELECT id FROM nfc_tags WHERE org_id=?', [orgId])).toBeNull();
});

it('checks the NFC switch and the shared tag allowance before adding inventory', async () => {
  const disabled = await setup(false);
  expect((await disabled.post()).status).toBe(409);
  const { db, orgId, post, kit } = await setup();
  const live = await tagRef(kit.env, orgId, 'live', '04112233445566');
  await run(
    db,
    "INSERT INTO org_entitlement_overrides(org_id,key,value,updated_at) VALUES (?,'nfc.tags','1',1)",
    [orgId],
  );
  await run(
    db,
    "INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at) VALUES (?,?,'live',?,'uid',?,1)",
    [kit.ctx.ids.id(), orgId, live.ref, live.hint],
  );
  expect((await post()).status).toBe(403);
  expect(await first(db, 'SELECT id FROM carriers WHERE org_id=?', [orgId])).toBeNull();
});

it('accepts only an exclusive verified blank with a seven-byte hexadecimal UID', () => {
  const input = {
    blank: { uid: '04a2240bff6e80' },
    lotId: '01890000-0000-7000-8000-000000000001',
    condition: 'verified_stock',
  };
  expect(CommissionSchema.safeParse(input).success).toBe(true);
  for (const uid of ['08aabbcc', '04a2240bff6e8000', '04a2240bff6e8x', '04a2240bff6e80 '])
    expect(CommissionSchema.safeParse({ ...input, blank: { uid } }).success).toBe(false);
  expect(CommissionSchema.safeParse({ ...input, tagId: input.lotId }).success).toBe(false);
  expect(CommissionSchema.safeParse({ ...input, condition: 'unknown' }).success).toBe(false);
  expect(
    CommissionSchema.safeParse({ ...input, blank: { ...input.blank, label: 'new' } }).success,
  ).toBe(false);
});
