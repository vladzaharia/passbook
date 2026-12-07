import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from '../../../../test/helpers/factories.ts';
import { run } from '../../platform/db.ts';
import { createDetachedContext, type ServiceContext } from '../../platform/service-context.ts';
import { f, h, setup, teardown } from '../api-keys/test-kit.ts';
import { flagsOf } from './flags.ts';

let ctx: ServiceContext;
let n = 0;
beforeEach(async () => {
  await setup();
  ctx = createDetachedContext(h.env, { clock: h.clock });
});
afterEach(teardown);

/** A standard org with one active admin member at `email`. */
async function orgWithAdmin(email: string, personal = false) {
  const fx = f();
  const user = await makeUser(fx, { primaryEmail: email });
  const org = await makeOrg(fx, {
    name: `Org ${++n}`,
    ...(personal ? { personalUserId: user.id } : {}),
  });
  const now = h.clock.now();
  const invitationId = fx.ids.id();
  await run(
    h.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?, ?)`,
    [invitationId, org.id, email, fx.ids.token(), now, now + 3600_000, now],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [fx.ids.id(), org.id, user.id, invitationId, now],
  );
  return org;
}

const setWebsite = (orgId: string, url: string) =>
  run(
    h.env.DB,
    `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'org.website', ?, ?)`,
    [`org:${orgId}`, JSON.stringify(url), h.clock.now()],
  );

describe('flagsOf', () => {
  it('lists an org whose active admin has an address at the request domain', async () => {
    const o = await orgWithAdmin('boss@members-a.example');
    const flags = await flagsOf(ctx, { email: 'new@members-a.example', org_url: null });
    expect(flags.orgs).toEqual([{ id: o.id, name: o.name, slug: o.slug, via: 'members' }]);
  });

  it('lists an org whose website setting has the request website host', async () => {
    const o = await makeOrg(f(), { name: 'Site Org' });
    await setWebsite(o.id, 'https://www.site-a.example/about');
    const flags = await flagsOf(ctx, {
      email: 'new@unrelated-a.example',
      org_url: 'https://site-a.example',
    });
    expect(flags.orgs).toEqual([{ id: o.id, name: o.name, slug: o.slug, via: 'website' }]);
  });

  it('never matches a free-mail domain', async () => {
    await orgWithAdmin('boss@gmail.com');
    const o = await makeOrg(f());
    await setWebsite(o.id, 'https://gmail.com');
    const flags = await flagsOf(ctx, { email: 'new@gmail.com', org_url: 'https://gmail.com' });
    expect(flags.orgs).toEqual([]);
  });

  it('does not list a personal org', async () => {
    await orgWithAdmin('me@personal-a.example', true);
    const flags = await flagsOf(ctx, { email: 'new@personal-a.example', org_url: null });
    expect(flags.orgs).toEqual([]);
  });

  it('caps the list at 5 with member matches first', async () => {
    const site = await makeOrg(f(), { name: 'Aaa site' });
    await setWebsite(site.id, 'https://cap-a.example');
    const members = [];
    for (let i = 0; i < 5; i++) members.push(await orgWithAdmin(`a${i}@cap-a.example`));
    const flags = await flagsOf(ctx, { email: 'new@cap-a.example', org_url: null });
    expect(flags.orgs).toHaveLength(5);
    expect(flags.orgs.every((o) => o.via === 'members')).toBe(true);
    expect(flags.orgs.map((o) => o.id).sort()).toEqual(members.map((o) => o.id).sort());
  });

  it('sets userId for an existing active user and null otherwise', async () => {
    const user = await makeUser(f(), { primaryEmail: 'known@user-a.example' });
    expect((await flagsOf(ctx, { email: 'known@user-a.example', org_url: null })).userId).toBe(
      user.id,
    );
    expect(
      (await flagsOf(ctx, { email: 'nobody@user-a.example', org_url: null })).userId,
    ).toBeNull();
  });
});
