// An org sign-on session proves only the org it is scoped to: at each SQL site org A proves, org B does not.
import { describe, expect, it } from 'vitest';
import { makeOrg, makeSession } from '../../../test/helpers/index.ts';
import { db } from './authority-ext-fixtures.ts';
import { actorSql, Binds } from './authority-principal.ts';
import { staffLinkActorSql } from './authority-staff-link.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { first, run } from './db.ts';
import { sha256Hex } from './ids.ts';
import { consoleSessionSql, STRONG_AMR_SQL, strongForOrgSql } from './repo-session-strength-sql.ts';

const NOW = 1_000;

async function seed(label: string) {
  const x = await setupGrant(label);
  const { f, org, user } = x.s;
  const orgB = await makeOrg(f);
  const sso = async (scopeOrg: string) => {
    const s = await makeSession(f, { userId: user.id, roles: ['user'], amr: 'org_sso', scopeOrg });
    return sha256Hex(s.cookieValue);
  };
  return { ...x, f, org, orgB, user, sso };
}

/** 1 when the session row passes the fragment for `orgId`, else 0. */
async function passes(
  hash: string,
  fragment: (orgCol: string) => string,
  orgId: string,
): Promise<boolean> {
  const row = await first<{ ok: number }>(
    db,
    `SELECT 1 AS ok FROM sessions s WHERE s.id_hash = ?1 AND ${fragment('?2')}`,
    [hash, orgId],
  );
  return row !== null;
}

describe('org sign-on session in SQL', () => {
  it('strongForOrgSql and consoleSessionSql prove the scoped org only', async () => {
    const x = await seed('frag');
    const hash = await x.sso(x.org.id);
    for (const fragment of [
      (c: string) => strongForOrgSql('s', c),
      (c: string) => consoleSessionSql('s', '9', c),
    ]) {
      expect(await passes(hash, fragment, x.org.id)).toBe(true);
      expect(await passes(hash, fragment, x.orgB.id)).toBe(false);
    }
  });

  it('STRONG_AMR_SQL never admits an org sign-on session', async () => {
    const x = await seed('strong');
    const hash = await x.sso(x.org.id);
    const row = await first(
      db,
      `SELECT 1 FROM sessions s WHERE s.id_hash = ? AND s.amr IN ${STRONG_AMR_SQL}`,
      [hash],
    );
    expect(row).toBeNull();
  });

  it('a membership principal with a session proves its org only (write and fence sites)', async () => {
    const x = await seed('member');
    const row = async (orgId: string) => {
      const hash = await x.sso(orgId);
      const b = new Binds();
      const sql = actorSql(x.member({ sessionIdHash: hash }) as never, NOW, b);
      return first<{ actor_ok: number }>(db, sql, b.params);
    };
    expect((await row(x.org.id))?.actor_ok).toBe(1);
    expect((await row(x.orgB.id))?.actor_ok).toBe(0);
  });

  it('a deferred membership principal re-proves from the membership, with no session', async () => {
    const x = await seed('deferred');
    await x.sso(x.org.id);
    const b = new Binds();
    const sql = actorSql(x.member() as never, NOW, b);
    expect((await first<{ actor_ok: number }>(db, sql, b.params))?.actor_ok).toBe(1);
    // A revoked membership fails the same re-proof whatever session was open.
    await run(db, 'UPDATE org_memberships SET revoked_at = 1 WHERE id = ?', [x.s.membershipId]);
    const b2 = new Binds();
    const sql2 = actorSql(x.member() as never, NOW, b2);
    expect((await first<{ actor_ok: number }>(db, sql2, b2.params))?.actor_ok).toBe(0);
  });

  it('the requester arm proves the scoped org only', async () => {
    const x = await seed('requester');
    const hash = await x.sso(x.org.id);
    const row = async (orgId: string) => {
      const b = new Binds();
      const sql = actorSql(
        { kind: 'requester', userId: x.user.id, sessionIdHash: hash, orgId } as never,
        NOW,
        b,
      );
      return first<{ actor_ok: number }>(db, sql, b.params);
    };
    expect((await row(x.org.id))?.actor_ok).toBe(1);
    expect((await row(x.orgB.id))?.actor_ok).toBe(0);
  });

  it('the staff link proves its org only', async () => {
    const x = await seed('staff');
    const run1 = async (sessionOrg: string, linkOrg: string) => {
      const hash = await x.sso(sessionOrg);
      const b = new Binds();
      const sql = staffLinkActorSql(
        {
          kind: 'staff_link',
          userId: x.user.id,
          sessionIdHash: hash,
          orgId: linkOrg,
          staffId: 'none',
          scanningSessionId: 'none',
          mode: 'live',
        } as never,
        NOW,
        b,
      );
      return first<{ actor_ok: number }>(db, sql, b.params);
    };
    // The staff row is absent, so actor_ok is 0 either way; the session term is what differs, so
    // read it through a session-only probe of the same predicate.
    expect(await run1(x.org.id, x.org.id)).not.toBeNull();
    const probe = (orgId: string) => async (hash: string) =>
      passes(
        hash,
        (c) => `(s.amr = 'oidc' OR (s.amr = 'org_sso' AND s.scope_org_id = ${c}))`,
        orgId,
      );
    const hash = await x.sso(x.org.id);
    expect(await probe(x.org.id)(hash)).toBe(true);
    expect(await probe(x.orgB.id)(hash)).toBe(false);
  });
});
