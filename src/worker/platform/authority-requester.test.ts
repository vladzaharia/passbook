import { describe, expect, it } from 'vitest';
import { makeOrg, makePass, makeSession, makeUser } from '../../../test/helpers/index.ts';
import { DATA_REQUEST_DUE_DAYS } from '../../shared/contracts/data-requests.ts';
import { grant } from './authority.ts';
import { exists } from './authority-cond.ts';
import { limitHitOf } from './authority-entitled.ts';
import { gt } from './authority-expr.ts';
import { codeOf, db, refusal } from './authority-ext-fixtures.ts';
import { scopeOf } from './authority-granted.ts';
import type { Principal } from './authority-principal.ts';
import { authorityPredicate } from './authority-read.ts';
import { REQUESTER_PURPOSE, REQUESTER_TABLES } from './authority-requester.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { all, first, run, type SqlValue } from './db.ts';
import { sha256Hex } from './ids.ts';

async function seed(label: string) {
  const x = await setupGrant(label);
  const hash = await sha256Hex(x.s.session.cookieValue);
  const own = (
    await makePass(x.s.f, {
      orgId: x.s.org.id,
      template: x.s.template.resolved,
      ownerUserId: x.s.user.id,
      persist: false,
    })
  ).id;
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
  const now = x.s.f.clock.now();
  const due = now + DATA_REQUEST_DUE_DAYS * 86_400_000;
  const file = (g: ReturnType<typeof mine>, id: string, userId = x.s.user.id) =>
    g.insertSelect(
      'data_requests',
      ['id', 'user_id', 'kind', 'state', 'created_at', 'due_at', 'row_version', 'subject_key'],
      [id, userId, 'export', 'open', now, due, 0, `sk-${id}`],
    );
  return { x, hash, now, due, requester, mine, file, own };
}
const row = (id: string) =>
  first<{ org_id: string; user_id: string; state: string }>(
    db,
    'SELECT org_id, user_id, state FROM data_requests WHERE id = ?',
    [id],
  );

const passRows = async (id: string) =>
  (
    await all<{ pass_id: string }>(
      db,
      'SELECT pass_id FROM data_request_passes WHERE request_id = ? ORDER BY pass_id',
      [id],
    )
  ).map((r) => r.pass_id);

describe('requester grant', () => {
  it('files for the session user in the principal org, and withdraws its own request', async () => {
    const { x, mine, file, own } = await seed('rq-basic');
    const id = x.s.f.ids.id();
    const g = mine(id);
    file(g, id);
    g.insertJoined('data_request_passes', {
      parents: { request_id: id },
      columns: ['pass_ref', 'pass_id', 'scrub_id', 'fence'],
      rows: [['ref', own, own, 'f']],
    });
    await g.commit();
    expect(await row(id)).toEqual({ org_id: x.s.org.id, user_id: x.s.user.id, state: 'open' });
    expect(await passRows(id)).toEqual([own]);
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
    g.update('data_requests', {
      set: { state: 'withdrawn' },
      where: { id, user_id: x.s.user.id, state: 'open' },
    });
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
    expect((await refusal(dead.commit()))?.code).toBe('ACTOR_CHANGED');
    expect(await row(id)).toBeNull();

    const live = await makeSession(x.s.f, { userId: x.s.user.id });
    const hash = await sha256Hex(live.cookieValue);
    const wrongUser = mine(id, requester({ sessionIdHash: hash, userId: x.s.admin.id }));
    file(wrongUser, id, x.s.admin.id);
    expect(await refusal(wrongUser.commit())).not.toBeNull();

    const elsewhere = await makeOrg(x.s.f);
    const g = mine(id, requester({ sessionIdHash: hash, orgId: elsewhere.id }));
    file(g, id);
    expect((await refusal(g.commit()))?.code).toBe('LINEAGE_CHANGED');
    expect(await row(id)).toBeNull();
  });

  const fileWith = (g: ReturnType<typeof grant>, id: string, passes: string[]) =>
    g.insertJoined('data_request_passes', {
      parents: { request_id: id },
      columns: ['pass_ref', 'pass_id', 'scrub_id', 'fence'],
      rows: passes.map((p) => [`ref-${p}`, p, p, 'f']),
    });

  it("does not add pass rows to another user's request, nor to none", async () => {
    const { x, mine, own } = await seed('rq-victim-passes');
    const victim = await makeUser(x.s.f);
    const id = x.s.f.ids.id();
    await run(
      db,
      "INSERT INTO data_requests (id, org_id, user_id, kind, state, subject_key, created_at, due_at, row_version) VALUES (?, ?, ?, 'export', 'open', ?, 1, 2, 0)",
      [id, x.s.org.id, victim.id, `sk-${id}`],
    );
    const g = mine(id);
    fileWith(g, id, [own]);
    expect((await refusal(g.commit()))?.code).toBe('LINEAGE_CHANGED');
    expect(await passRows(id)).toEqual([]);
    const none = x.s.f.ids.id();
    const h = mine(none);
    fileWith(h, none, [own]);
    expect((await refusal(h.commit()))?.code).toBe('LINEAGE_CHANGED');
    expect(await passRows(none)).toEqual([]);
  });

  it("queues only the person's own passes in the grant's org", async () => {
    const { x, mine, file, own } = await seed('rq-own-passes');
    const id = x.s.f.ids.id();
    const g = mine(id);
    file(g, id);
    fileWith(g, id, [x.s.pass.id]);
    expect((await refusal(g.commit()))?.code).toBe('LINEAGE_CHANGED');
    expect(await passRows(id)).toEqual([]);
    expect(await row(id)).toBeNull();
    const mixed = mine(id);
    file(mixed, id);
    fileWith(mixed, id, [own, x.s.pass.id]);
    expect((await refusal(mixed.commit()))?.code).toBe('LINEAGE_CHANGED');
    expect(await passRows(id)).toEqual([]);

    const elsewhere = await makeOrg(x.s.f);
    const away = x.s.f.ids.id();
    const hash = await sha256Hex(x.s.session.cookieValue);
    const h = mine(away, {
      kind: 'requester',
      userId: x.s.user.id,
      sessionIdHash: hash,
      orgId: elsewhere.id,
    });
    file(h, away);
    fileWith(h, away, [own]);
    expect((await refusal(h.commit()))?.code).toBe('LINEAGE_CHANGED');
    expect(await passRows(away)).toEqual([]);
  });

  it('writes the filing columns only, and a withdraw only withdraws', async () => {
    const { x, mine } = await seed('rq-columns');
    const id = x.s.f.ids.id();
    const g = mine(id);
    expect(
      codeOf(() =>
        g.insertJoined('data_request_passes', {
          parents: { request_id: id },
          columns: ['pass_ref', 'phase'],
          rows: [['r', 'scrubbed']],
        }),
      ),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    const where = { id, user_id: x.s.user.id, state: 'open' };
    const bad = (opts: Omit<Parameters<typeof g.update>[1], 'where'>) =>
      codeOf(() => g.update('data_requests', { where, ...opts }));
    expect(bad({ set: { state: 'erasing' } })).toBe('GRANT_SCOPE_OVERRIDE');
    expect(bad({ set: { state: 'withdrawn', phase: 'passes' } })).toBe('GRANT_SCOPE_OVERRIDE');
    expect(bad({ set: { state: 'withdrawn', erase_lease_until: 9 } })).toBe('GRANT_SCOPE_OVERRIDE');
    expect(bad({ set: { state: 'withdrawn' }, inc: ['user_id'] })).toBe('GRANT_SCOPE_OVERRIDE');
    expect(bad({ set: { state: 'withdrawn' }, inc: ['id'] })).toBe('GRANT_SCOPE_OVERRIDE');
    expect(bad({ set: { state: 'withdrawn' }, inc: ['row_version'] })).toBeNull();
  });

  it('files only its own open request, or an erasure inside the grace', async () => {
    const { x, mine, own, now, due } = await seed('rq-filing');
    const id = x.s.f.ids.id();
    const base = [
      'id',
      'user_id',
      'kind',
      'state',
      'created_at',
      'due_at',
      'row_version',
      'subject_key',
    ];
    const vals = (state = 'open'): SqlValue[] => [
      id,
      x.s.user.id,
      'export',
      state,
      now,
      due,
      0,
      'sk',
    ];
    const put = (extra: string[] = [], more: SqlValue[] = [], state?: string, opts?: object) =>
      codeOf(() =>
        mine(id).insertSelect(
          'data_requests',
          [...base, ...extra],
          [...vals(state), ...more],
          opts,
        ),
      );
    expect(put(['export_key'], ['exports/o/x.json'])).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put(['closed_at'], [1])).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put([], [], 'done')).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put([], [], 'erasing')).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put(['phase', 'erase_lease_until'], ['passes', 1], 'erasing')).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(put(['phase'], ['passes'])).toBe('GRANT_SCOPE_OVERRIDE');
    expect(
      put([], [], undefined, {
        from: { table: 'data_requests', where: { id: 'v' }, copy: { export_key: 'export_key' } },
      }),
    ).toBe('GRANT_SCOPE_OVERRIDE');
    const grace = ['phase', 'erase_lease_until'];
    const lease = (ms: number): SqlValue[] => ['passes', now + ms];
    const erase = (more: SqlValue[], kind = 'erasure') =>
      codeOf(() =>
        mine(id).insertSelect(
          'data_requests',
          [...base, ...grace],
          [id, x.s.user.id, kind, 'erasing', now, due, 0, 'sk', ...more],
        ),
      );
    expect(erase(lease(1))).toBe('GRANT_SCOPE_OVERRIDE');
    expect(erase(lease(60_000 - 1))).toBe('GRANT_SCOPE_OVERRIDE');
    expect(erase(lease(15 * 60_000), 'export')).toBe('GRANT_SCOPE_OVERRIDE');
    expect(erase(lease(15 * 60_000 - 60_000))).toBeNull();
    const at = (created: number, dueAt: number) =>
      codeOf(() =>
        mine(id).insertSelect('data_requests', base, [
          id,
          x.s.user.id,
          'export',
          'open',
          created,
          dueAt,
          0,
          'sk',
        ]),
      );
    expect(at(now - 86_400_000, due - 86_400_000)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(at(now + 5, due + 5)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(at(now, due + 1)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(at(now, due - 1)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(at(now - 1000, due - 1000)).toBeNull();
    const g = mine(id);
    g.insertSelect(
      'data_requests',
      [...base, ...grace],
      [id, x.s.user.id, 'erasure', 'erasing', now, due, 0, 'sk', 'passes', now + 15 * 60_000],
    );
    fileWith(g, id, [own]);
    await g.commit();
    expect((await row(id))?.state).toBe('erasing');
  });

  it('names a fence in every pass row', async () => {
    const { x, mine, own } = await seed('rq-fence');
    const id = x.s.f.ids.id();
    const put = (columns: string[], rows: SqlValue[][]) =>
      codeOf(() =>
        mine(id).insertJoined('data_request_passes', {
          parents: { request_id: id },
          columns,
          rows,
        }),
      );
    expect(put(['pass_ref', 'pass_id', 'scrub_id'], [['r', own, own]])).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(put(['pass_ref', 'pass_id', 'scrub_id', 'fence'], [['r', own, own, null]])).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    expect(put(['pass_ref', 'pass_id', 'scrub_id', 'fence'], [['r', own, own, '']])).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
  });

  it('withdraws only an open request or an erasure inside the grace, as the user, clearing text', async () => {
    const { x, mine } = await seed('rq-withdraw');
    const id = x.s.f.ids.id();
    const g = mine(id);
    const own = { id, user_id: x.s.user.id };
    const put = (set: Record<string, SqlValue>, where: Record<string, unknown>, inc?: string[]) =>
      codeOf(() =>
        g.update('data_requests', { set, where: where as never, ...(inc ? { inc } : {}) }),
      );
    const w = { state: 'withdrawn' };
    expect(put(w, own)).toBe('GRANT_SCOPE_OVERRIDE');
    for (const state of ['done', 'declined', 'erasing'])
      expect(put(w, { ...own, state })).toBe('GRANT_SCOPE_OVERRIDE');
    const mid = { ...own, state: 'erasing', phase: 'passes', erase_last_at: null };
    expect(put(w, { ...mid, erase_lease_until: gt(0) })).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put(w, { ...mid, erase_lease_until: gt(x.s.f.clock.now()) })).toBeNull();
    expect(put(w, { ...mid, erase_last_at: 5, erase_lease_until: gt(x.s.f.clock.now()) })).toBe(
      'GRANT_SCOPE_OVERRIDE',
    );
    const open = { ...own, state: 'open' };
    expect(put({ ...w, closed_by: 'u:someone' }, open)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put({ ...w, closed_by: `u:${x.s.user.id}` }, open)).toBeNull();
    expect(put({ ...w, contact_email: 'a@b.c' }, open)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put({ ...w, note: 'x' }, open)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put({ ...w, contact_email: null, note: null }, open)).toBeNull();
    expect(put({ ...w, row_version: 9 }, open)).toBe('GRANT_SCOPE_OVERRIDE');
    expect(put(w, open, ['row_version'])).toBeNull();
  });

  it('refuses an inactive user, a deleted org, and the parts it does not hold', async () => {
    const { x, mine, file } = await seed('rq-states');
    const id = x.s.f.ids.id();
    await run(db, "UPDATE users SET status = 'disabled' WHERE id = ?", [x.s.user.id]);
    const off = mine(id);
    file(off, id);
    expect((await refusal(off.commit()))?.code).toBe('ACTOR_CHANGED');
    await run(db, "UPDATE users SET status = 'active' WHERE id = ?", [x.s.user.id]);
    await run(db, "UPDATE orgs SET status = 'deleted' WHERE id = ?", [x.s.org.id]);
    const gone = mine(id);
    file(gone, id);
    expect((await refusal(gone.commit()))?.code).toBe('ORG_ACCESS_CHANGED');
    expect(await row(id)).toBeNull();

    const g = mine(id);
    for (const call of [
      () => g.include(),
      () => g.joined('data_request_passes', { via: 'request_id', where: {} } as never),
      () => g.spendHelpGrant({} as never),
    ])
      expect(codeOf(call)).toBe('GRANT_SCOPE_OVERRIDE');
  });

  it('is never a read fence', async () => {
    const { requester } = await seed('rq-read');
    expect(() => authorityPredicate(requester(), { scope: 'org', now: 1 })).toThrow(/requester/);
    await expect(
      limitHitOf(db, 'org', requester(), 1, [
        {
          reason: 'LIMIT_HIT',
          ok: () => '1',
          limit: { key: 'passes.max', count: exists('passes', { id: 'x' }), adding: 1 },
        } as never,
      ]),
    ).rejects.toThrow(/requester/);
  });

  it('refuses a repeated column name, which SQLite would store the first of', async () => {
    const { x, mine, own, now, due } = await seed('rq-dup');
    const victim = await makeUser(x.s.f);
    const id = x.s.f.ids.id();
    const cols = [
      'id',
      'user_id',
      'user_id',
      'kind',
      'state',
      'state',
      'created_at',
      'due_at',
      'row_version',
    ];
    const vals = [id, victim.id, x.s.user.id, 'erasure', 'erasing', 'open', now, due, 0];
    expect(codeOf(() => mine(id).insertSelect('data_requests', cols, vals))).toBe(
      'GRANT_BAD_PURPOSE',
    );
    expect(
      codeOf(() =>
        mine(id).insertJoined('data_request_passes', {
          parents: { request_id: id },
          columns: ['pass_ref', 'pass_id', 'pass_id', 'scrub_id', 'fence'],
          rows: [['r', own, own, own, 'f']],
        }),
      ),
    ).toBe('GRANT_BAD_PURPOSE');
    expect(await row(id)).toBeNull();
    expect(await passRows(id)).toEqual([]);
  });
});
