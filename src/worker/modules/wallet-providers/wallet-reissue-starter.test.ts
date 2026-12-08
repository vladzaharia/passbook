import { afterEach, describe, expect, it } from 'vitest';
import { makeApiKey, makeUser } from '../../../../test/helpers/factories.ts';
import { run } from '../../platform/db.ts';
import { OrgActor } from '../orgs/org-actor.ts';
import { fixture, restore } from './google-runtime-test-fixtures.ts';
import { reissueStarterStill } from './wallet-reissue-starter.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
});

describe('reissueStarterStill', () => {
  it('lets a system start and a live key with passes:write go on', async () => {
    const { f } = await fixture();
    const orgId = f.kit.org.id;
    const key = await makeApiKey(f.kit.fx, { orgId, scopes: ['passes:write'] });
    expect(await reissueStarterStill(f.kit.ctx, { type: 'system', id: null }, orgId, null)).toBe(
      true,
    );
    expect(await reissueStarterStill(f.kit.ctx, { type: 'api_key', id: key.id }, orgId, null)).toBe(
      true,
    );
  });

  it('refuses a key without the scope, a user with no access, and a start with no id', async () => {
    const { f } = await fixture();
    const orgId = f.kit.org.id;
    const read = await makeApiKey(f.kit.fx, { orgId, scopes: ['passes:read'] });
    const user = await makeUser(f.kit.fx);
    expect(
      await reissueStarterStill(f.kit.ctx, { type: 'api_key', id: read.id }, orgId, null),
    ).toBe(false);
    expect(
      await reissueStarterStill(
        f.kit.ctx,
        { type: 'user', id: user.id },
        orgId,
        OrgActor.unscoped(user.id),
      ),
    ).toBe(false);
    expect(await reissueStarterStill(f.kit.ctx, { type: 'user', id: null }, orgId, null)).toBe(
      false,
    );
  });

  it('refuses a key of an org that is no longer active', async () => {
    const { f } = await fixture();
    const orgId = f.kit.org.id;
    const key = await makeApiKey(f.kit.fx, { orgId, scopes: ['passes:write'] });
    await run(f.kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [orgId]);
    expect(await reissueStarterStill(f.kit.ctx, { type: 'api_key', id: key.id }, orgId, null)).toBe(
      false,
    );
  });
});
