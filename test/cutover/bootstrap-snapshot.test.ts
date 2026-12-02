import { describe, expect, it } from 'vitest';
import { run } from '../../src/worker/platform/db.ts';
import { snapshotSql } from '../../tools/lib/bootstrap-tenancy.ts';
import { fixtures, makeEnv, makeOrg, makeUser } from '../helpers/index.ts';

interface Snapshot {
  owner: { id: string; primary_email: string } | null;
  ownerStubAdmin: number;
  orgs: { id: string; slug: string; stub: number }[] | null;
}

/** Northwind's owner, a Stub org, a paid org, a deleted one and a personal-named one. */
/** D1 lasts the whole file, so each test seeds under its own tag. */
async function seed(tag: string, adminOfStub: boolean) {
  const env = await makeEnv();
  const f = fixtures(env);
  const db = env.DB;
  const owner = await makeUser(f, { primaryEmail: `owner-${tag}@northwind.test` });
  const stub = await makeOrg(f, { preset: 'trial', slug: `northwind-stub-${tag}` });
  await makeOrg(f, { preset: 'standard', slug: `northwind-paid-${tag}` });
  const gone = await makeOrg(f, { preset: 'trial', slug: `northwind-gone-${tag}` });
  await run(db, "UPDATE orgs SET status = 'deleted' WHERE id = ?", [gone.id]);
  await makeOrg(f, { preset: 'trial', slug: `personal-northwind-${tag}` });
  if (adminOfStub) {
    const inv = f.ids.id();
    const at = f.clock.now();
    await run(
      db,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, 'i@northwind.test', '["org_admin"]', ?, ?, ?, ?)`,
      [inv, stub.id, f.ids.token(), at, at + 1000, at],
    );
    await run(
      db,
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
       VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
      [f.ids.id(), stub.id, owner.id, inv, at],
    );
  }
  return { db, owner };
}

async function snapshot(db: D1Database, email: string): Promise<Snapshot> {
  const row = await db.prepare(snapshotSql(email)).first<{ snapshot: string }>();
  return JSON.parse(row?.snapshot ?? '{}') as Snapshot;
}

const slugs = (s: Snapshot, tag: string) =>
  (s.orgs ?? []).filter((o) => o.slug.endsWith(`-${tag}`)).map((o) => [o.slug, o.stub]);

describe('snapshotSql against the current schema', () => {
  it('flags Stub orgs, skips deleted and personal ones, and reports no owner Stub admin', async () => {
    const { db, owner } = await seed('plain', false);
    const s = await snapshot(db, owner.primaryEmail);
    expect(s.owner).toEqual({ id: owner.id, primary_email: owner.primaryEmail });
    expect(s.ownerStubAdmin).toBe(0);
    expect(slugs(s, 'plain').sort()).toEqual([
      ['northwind-paid-plain', 0],
      ['northwind-stub-plain', 1],
    ]);
  });

  it('reports the owner as admin of a live Stub org and leaves that org out of the orgs to join', async () => {
    const { db, owner } = await seed('admin', true);
    const s = await snapshot(db, owner.primaryEmail);
    expect(s.ownerStubAdmin).toBe(1);
    expect(slugs(s, 'admin')).toEqual([['northwind-paid-admin', 0]]);
  });
});
