import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';
import { f, h } from '../api-keys/test-kit.ts';
import { type Rig, rig, teardown } from '../idp/invitations/invitations-test-fixtures.ts';
import { isStubSlotAbort } from './linkage-guard.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const db = () => r.h.env.DB;
const ADMIN = '["org_admin"]';
const stubOrg = async (preset = 'trial') => (await makeOrg(f(), { preset })).id;

async function member(orgId: string, userId: string, roles = ADMIN) {
  const inv = f().ids.id();
  const now = r.h.clock.now();
  await run(
    db(),
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [inv, orgId, `i-${inv}@x.test`, roles, f().ids.token(), now, now + 1000, now],
  );
  const id = f().ids.id();
  await run(
    db(),
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, orgId, userId, inv, roles, now],
  );
  return id;
}

/** A person who administers two live Stub orgs, as data written before the rule existed. */
async function legacyAdmin() {
  const user = await makeUser(f());
  const a = await stubOrg();
  const b = await stubOrg();
  await member(a, user.id);
  const bMembership = await withoutTrigger(db(), 'org_memberships_stub_one_per_admin', () =>
    member(b, user.id),
  );
  return { user, a, b, bMembership };
}

const platformSession = async () => {
  const u = await makeUser(f());
  return makeSession(f(), { userId: u.id, roles: ['admin', 'user'], lifetimeMs: 86_400_000 });
};

describe('STUB_ONE_PER_ADMIN on data that already breaks it', () => {
  it('lets an unrelated write pass', async () => {
    const { user, a } = await legacyAdmin();
    await run(db(), "UPDATE orgs SET name = 'Renamed' WHERE id = ?", [a]);
    await expect(member(a, (await makeUser(f())).id, '["read_only"]')).resolves.toBeTruthy();
    expect(user.id).toBeTruthy();
  });

  it('lets a role change that keeps org_admin pass, and refuses one that adds it', async () => {
    const { user, b, bMembership } = await legacyAdmin();
    const now = r.h.clock.now() + 1;
    const inv = f().ids.id();
    await batch(db(), [
      stmt(db(), 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [now, bMembership]),
      stmt(
        db(),
        `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          inv,
          b,
          'keep@x.test',
          '["org_admin","template_author"]',
          f().ids.token(),
          now,
          now + 1000,
          now,
        ],
      ),
      stmt(
        db(),
        `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [f().ids.id(), b, user.id, inv, '["org_admin","template_author"]', now],
      ),
    ]);
    expect(
      await all(
        db(),
        'SELECT roles FROM org_memberships WHERE org_id = ? AND user_id = ? AND revoked_at IS NULL',
        [b, user.id],
      ),
    ).toEqual([{ roles: '["org_admin","template_author"]' }]);

    const other = await makeUser(f());
    await member(await stubOrg(), other.id);
    const second = await stubOrg();
    await expect(member(second, other.id)).rejects.toSatisfy(isStubSlotAbort);
  });

  it('lets a Stub-to-Stub rewrite pass, but not a paid-to-Stub one', async () => {
    const { a, b } = await legacyAdmin();
    const sub = await first<{ id: string; catalog_version: number }>(
      db(),
      "SELECT id, catalog_version FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
      [b],
    );
    const insert = (org: string, prev: string | null) =>
      run(
        db(),
        `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind, previous_id)
         VALUES (?, ?, ?, 'trial', 'year', 'active', 2, 'admin', ?)`,
        [f().ids.id(), org, sub?.catalog_version ?? 1, prev],
      );
    await run(db(), "UPDATE billing_subscriptions SET status = 'ended', ends_at = 2 WHERE id = ?", [
      sub?.id ?? '',
    ]);
    await expect(insert(b, sub?.id ?? '')).resolves.toBeTruthy();
    // A paid org moving to Stub is a new Stub and still refused.
    const paid = await stubOrg('standard');
    await member(
      paid,
      (
        await first<{ user_id: string }>(
          db(),
          'SELECT user_id FROM org_memberships WHERE org_id = ?',
          [a],
        )
      )?.user_id ?? '',
    );
    const paidSub = await first<{ id: string }>(
      db(),
      "SELECT id FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
      [paid],
    );
    await run(db(), "UPDATE billing_subscriptions SET status = 'ended', ends_at = 2 WHERE id = ?", [
      paidSub?.id ?? '',
    ]);
    await expect(insert(paid, paidSub?.id ?? '')).rejects.toSatisfy(isStubSlotAbort);
  });
});

describe('a Stub org that comes back counts again', () => {
  async function twoWithOneAway(away: 'deleted' | 'suspended') {
    const user = await makeUser(f());
    await member(await stubOrg(), user.id);
    const b = await stubOrg();
    await run(db(), 'UPDATE orgs SET status = ?, closed_at = ?, purge_after = ? WHERE id = ?', [
      away,
      away === 'deleted' ? r.h.clock.now() : null,
      away === 'deleted' ? r.h.clock.now() + 86_400_000 : null,
      b,
    ]);
    await withoutTrigger(db(), 'org_memberships_stub_one_per_admin', () => member(b, user.id));
    return b;
  }

  it('refuses a reopen', async () => {
    const b = await twoWithOneAway('deleted');
    const session = await platformSession();
    const res = await h.call(`/api/v1/orgs/${b}/reopen`, {
      method: 'POST',
      headers: session.headers,
    });
    await expectProblem(res, 409, 'STUB_ONE_PER_ADMIN');
    expect(
      (await first<{ status: string }>(db(), 'SELECT status FROM orgs WHERE id = ?', [b]))?.status,
    ).toBe('deleted');
  });

  it('refuses an unsuspend', async () => {
    const b = await twoWithOneAway('suspended');
    const session = await platformSession();
    const res = await h.call(`/api/v1/orgs/${b}/status`, {
      method: 'POST',
      headers: session.headers,
      json: { status: 'active' },
    });
    await expectProblem(res, 409, 'STUB_ONE_PER_ADMIN');
  });

  it('is held by the database as well', async () => {
    const b = await twoWithOneAway('suspended');
    await expect(
      run(db(), "UPDATE orgs SET status = 'active' WHERE id = ?", [b]),
    ).rejects.toSatisfy(isStubSlotAbort);
  });
});

describe('POST /orgs by a platform admin', () => {
  it('does not add the admin to a Stub org unless asked, so a second Stub is allowed', async () => {
    const session = await platformSession();
    const body = (slug: string) => ({ name: slug, slug, preset: 'trial' });
    for (const slug of ['stub-one', 'stub-two']) {
      const res = await h.call('/api/v1/orgs', {
        method: 'POST',
        headers: session.headers,
        json: body(slug),
      });
      expect(res.status).toBe(201);
    }
    expect(
      await all(
        db(),
        'SELECT 1 FROM org_memberships m JOIN orgs o ON o.id = m.org_id WHERE o.slug IN (?, ?)',
        ['stub-one', 'stub-two'],
      ),
    ).toEqual([]);
  });

  it('still adds the admin to a paid org by default', async () => {
    const session = await platformSession();
    const res = await h.call('/api/v1/orgs', {
      method: 'POST',
      headers: session.headers,
      json: { name: 'Paid', slug: 'paid-org', preset: 'standard' },
    });
    expect(res.status).toBe(201);
    expect(
      (
        await all(
          db(),
          "SELECT 1 FROM org_memberships m JOIN orgs o ON o.id = m.org_id WHERE o.slug = 'paid-org'",
        )
      ).length,
    ).toBe(1);
  });

  it('refuses an explicit addMe on a second Stub', async () => {
    const session = await platformSession();
    const one = await h.call('/api/v1/orgs', {
      method: 'POST',
      headers: session.headers,
      json: { name: 'One', slug: 'add-one', preset: 'trial', addMe: true },
    });
    expect(one.status).toBe(201);
    const two = await h.call('/api/v1/orgs', {
      method: 'POST',
      headers: session.headers,
      json: { name: 'Two', slug: 'add-two', preset: 'trial', addMe: true },
    });
    await expectProblem(two, 409, 'STUB_ONE_PER_ADMIN');
  });
});
