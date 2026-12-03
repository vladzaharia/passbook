import { describe, expect, it } from 'vitest';
import { makeOrg, makeSession, makeUser } from '../../../test/helpers/index.ts';
import { grant } from './authority.ts';
import { codeOf, db, refusal } from './authority-ext-fixtures.ts';
import { scopeOf } from './authority-granted.ts';
import type { Principal } from './authority-principal.ts';
import { REQUESTER_PURPOSE, REQUESTER_TABLES } from './authority-requester.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { first, run } from './db.ts';
import { sha256Hex } from './ids.ts';

async function seed(label: string) {
  const x = await setupGrant(label);
  const hash = await sha256Hex(x.s.session.cookieValue);
  const requester = (over: Partial<Extract<Principal, { kind: 'requester' }>> = {}): Principal => ({
    kind: 'requester',
    userId: x.s.user.id,
    sessionIdHash: hash,
    orgId: x.s.org.id,
    ...over,
  });
  const mine = (id: string, p = requester()) =>
    grant(x.route, {
      purpose: REQUESTER_PURPOSE,
      principal: p,
      target: id,
      tables: REQUESTER_TABLES,
    });
  const file = (g: ReturnType<typeof mine>, id: string, userId = x.s.user.id) =>
    g.insertSelect(
      'data_requests',
      ['id', 'user_id', 'kind', 'state', 'created_at', 'due_at', 'row_version', 'subject_key'],
      [id, userId, 'export', 'open', 1, 2, 0, `sk-${id}`],
    );
  return { x, hash, requester, mine, file };
}
const row = (id: string) =>
  first<{ org_id: string; user_id: string; state: string }>(
    db,
    'SELECT org_id, user_id, state FROM data_requests WHERE id = ?',
    [id],
  );

describe('requester grant', () => {
  it('files for the session user in the principal org, and withdraws its own request', async () => {
    const { x, mine, file } = await seed('rq-basic');
    const id = x.s.f.ids.id();
    const g = mine(id);
    file(g, id);
    g.insertJoined('data_request_passes', {
      parents: { request_id: id },
      columns: ['pass_ref', 'pass_id', 'scrub_id'],
      rows: [['ref', x.s.pass.id, x.s.pass.id]],
    });
    await g.commit();
    expect(await row(id)).toEqual({ org_id: x.s.org.id, user_id: x.s.user.id, state: 'open' });
    const w = mine(id);
    const u = w.update('data_requests', {
      set: { state: 'withdrawn' },
      where: { id, user_id: x.s.user.id, state: 'open' },
      returning: ['id'],
    });
    const out = await w.commit();
    expect(out[w.indexOf(u)]?.results).toHaveLength(1);
    expect((await row(id))?.state).toBe('withdrawn');
  });

  it('is refused for every other principal kind', async () => {
    const { x } = await seed('rq-kinds');
    const p: Principal[] = [
      {
        kind: 'membership',
        membershipId: x.s.membershipId,
        mode: 'live',
        via: 'deferred',
        orgAccessRevision: 1,
        userAccessRevision: 1,
        allowRequestContext: true,
      },
      { kind: 'api_key', keyId: x.s.key.id, scope: 'passes:write' },
      { kind: 'scanner', scannerId: x.s.scannerId, credentialEpoch: 1 },
      {
        kind: 'holder',
        passId: x.s.pass.id,
        proof: { via: 'verified_email', userId: x.s.user.id },
      },
      { kind: 'join', linkId: 'l', generation: 1 },
      { kind: 'platform', userId: x.s.admin.id, sessionIdHash: 'h', orgId: x.s.org.id },
    ];
    for (const principal of p)
      expect(
        codeOf(() =>
          scopeOf({ purpose: REQUESTER_PURPOSE, principal, target: 'r', tables: REQUESTER_TABLES }),
        ),
      ).toBe('GRANT_BAD_PRINCIPAL');
  });

  it('holds only its purpose, org scope, a target and the two tables', async () => {
    const { requester } = await seed('rq-shape');
    const bad = (input: Partial<Parameters<typeof scopeOf>[0]>) =>
      codeOf(() =>
        scopeOf({
          purpose: REQUESTER_PURPOSE,
          principal: requester(),
          target: 'r',
          tables: REQUESTER_TABLES,
          ...input,
        }),
      );
    expect(bad({})).toBeNull();
    expect(bad({ purpose: 'org.data_request.create' })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ purpose: 'org_mode.data_request.requester' })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ purpose: 'platform.data_request.requester' })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ target: undefined })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ tables: undefined })).toBe('GRANT_BAD_PRINCIPAL');
    expect(bad({ tables: ['data_requests', 'passes'] })).toBe('GRANT_BAD_PRINCIPAL');
  });

  it('refuses a write outside the two tables and any other verb', async () => {
    const { x, mine } = await seed('rq-writes');
    const id = x.s.f.ids.id();
    const g = mine(id);
    expect(
      codeOf(() => g.update('passes', { set: { display_title: 'x' }, where: { id: x.s.pass.id } })),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(codeOf(() => g.insertSelect('audit_log', ['id'], ['x']))).not.toBeNull();
    expect(codeOf(() => g.delete('data_requests', { where: { id, user_id: x.s.user.id } }))).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(
      codeOf(() =>
        g.upsert('data_requests', ['id'], [id], { conflict: ['id'], update: [] } as never),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
  });

  it("refuses another user's row or request id, and a re-pointed key column", async () => {
    const { x, mine, file } = await seed('rq-other');
    const other = await makeUser(x.s.f);
    const id = x.s.f.ids.id();
    expect(codeOf(() => file(mine(id), id, other.id))).toBe('GRANT_SCOPE_OVERRIDE');
    expect(codeOf(() => file(mine(id), x.s.f.ids.id()))).toBe('GRANT_SCOPE_OVERRIDE');
    const g = mine(id);
    expect(
      codeOf(() =>
        g.update('data_requests', {
          set: { user_id: other.id },
          where: { id, user_id: x.s.user.id },
        }),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(
      codeOf(() =>
        g.update('data_requests', {
          set: { state: 'withdrawn' },
          where: { id, user_id: other.id },
        }),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    expect(
      codeOf(() =>
        g.insertJoined('data_request_passes', {
          parents: { request_id: 'else' },
          columns: ['pass_ref'],
          rows: [['r']],
        }),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
  });

  it('does not touch a request of another user in the same org', async () => {
    const { x, mine } = await seed('rq-victim');
    const victim = await makeUser(x.s.f);
    const id = x.s.f.ids.id();
    await run(
      db,
      "INSERT INTO data_requests (id, org_id, user_id, kind, state, subject_key, created_at, due_at, row_version) VALUES (?, ?, ?, 'export', 'open', ?, 1, 2, 0)",
      [id, x.s.org.id, victim.id, `sk-${id}`],
    );
    const g = mine(id);
    g.update('data_requests', { set: { state: 'withdrawn' }, where: { id, user_id: x.s.user.id } });
    await g.commit();
    expect((await row(id))?.state).toBe('open');
  });

  it('refuses a dead session and a mismatched user, and takes the org from the principal', async () => {
    const { x, mine, requester, file } = await seed('rq-actor');
    const id = x.s.f.ids.id();
    await run(db, 'UPDATE sessions SET revoked_at = 1 WHERE id_hash = ?', [
      await sha256Hex(x.s.session.cookieValue),
    ]);
    const dead = mine(id);
    file(dead, id);
    expect((await refusal(dead.commit()))?.code).toBeDefined();
    expect(await row(id)).toBeNull();

    const live = await makeSession(x.s.f, { userId: x.s.user.id });
    const hash = await sha256Hex(live.cookieValue);
    const wrongUser = mine(id, requester({ sessionIdHash: hash, userId: x.s.admin.id }));
    file(wrongUser, id, x.s.admin.id);
    expect(await refusal(wrongUser.commit())).not.toBeNull();

    const elsewhere = await makeOrg(x.s.f);
    const g = mine(id, requester({ sessionIdHash: hash, orgId: elsewhere.id }));
    file(g, id);
    await g.commit();
    expect((await row(id))?.org_id).toBe(elsewhere.id);
  });
});
