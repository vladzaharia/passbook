import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { all, first, run } from '../../platform/db.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';

const kit = setupStaffAdminTestKit();
const { codeOf, itemPath, list, query, send } = kit;
let f: typeof kit.f;
let env: typeof kit.env;
let orgId: typeof kit.orgId;
beforeEach(() => {
  ({ f, env, orgId } = kit);
});

const linkPath = (id: string) => `/${id}/link${query()}`;
const link = (id: string, email: string) => send('PUT', linkPath(id), { email });
const rowOf = (id: string) =>
  first<{ user_id: string | null }>(env.DB, 'SELECT user_id FROM scan_staff WHERE id = ?', [id]);
const actions = async () =>
  (
    await all<{ action: string }>(
      env.DB,
      "SELECT action FROM audit_log WHERE action LIKE 'scan_staff.%link'",
    )
  ).map((r) => r.action);

describe('staff link', () => {
  it('links by email, shows the link in the list without an email, and unlinks', async () => {
    const person = await makeScanStaff(f, { orgId });
    const user = await makeUser(f);
    const res = await link(person.id, user.primaryEmail.toUpperCase());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { link: { userId: string; name: string | null } };
    expect(body.link.userId).toBe(user.id);
    expect(JSON.stringify(body)).not.toContain(user.primaryEmail);
    expect((await rowOf(person.id))?.user_id).toBe(user.id);
    const listed = (await list()).find((s) => s.id === person.id);
    expect(listed?.link?.userId).toBe(user.id);
    expect((await link(person.id, user.primaryEmail)).status).toBe(200);
    const gone = await send('DELETE', linkPath(person.id));
    expect(gone.status).toBe(200);
    expect(((await gone.json()) as { link: unknown }).link).toBeNull();
    expect((await rowOf(person.id))?.user_id).toBeNull();
    expect((await list()).find((s) => s.id === person.id)?.link ?? null).toBeNull();
    expect(await actions()).toEqual(
      expect.arrayContaining(['scan_staff.link', 'scan_staff.unlink']),
    );
  });

  it('refuses an unknown email, a person linked twice, a linked row and a revoked row', async () => {
    const a = await makeScanStaff(f, { orgId });
    const b = await makeScanStaff(f, { orgId });
    const c = await makeScanStaff(f, { orgId, disabled: true });
    const user = await makeUser(f);
    const other = await makeUser(f);
    let res = await link(a.id, 'nobody@example.test');
    expect(res.status).toBe(404);
    expect(await codeOf(res)).toBe('SCAN_STAFF_USER_NOT_FOUND');
    expect((await link(a.id, user.primaryEmail)).status).toBe(200);
    res = await link(b.id, user.primaryEmail);
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('SCAN_STAFF_USER_LINKED');
    res = await link(a.id, other.primaryEmail);
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('SCAN_STAFF_ALREADY_LINKED');
    res = await link(c.id, other.primaryEmail);
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('SCAN_STAFF_REVOKED');
    expect((await rowOf(b.id))?.user_id).toBeNull();
    expect((await rowOf(c.id))?.user_id).toBeNull();
  });

  it('clears the link when the person is disabled, so enabling again cannot collide', async () => {
    const a = await makeScanStaff(f, { orgId });
    const b = await makeScanStaff(f, { orgId });
    const user = await makeUser(f);
    await link(a.id, user.primaryEmail);
    expect((await send('PATCH', itemPath(a.id), { disabled: true })).status).toBe(200);
    expect((await rowOf(a.id))?.user_id).toBeNull();
    expect((await link(b.id, user.primaryEmail)).status).toBe(200);
    expect((await send('PATCH', itemPath(a.id), { disabled: false })).status).toBe(200);
    expect((await rowOf(a.id))?.user_id).toBeNull();
  });

  it('does not take a seat, and refuses another org and a non-session caller', async () => {
    const a = await makeScanStaff(f, { orgId });
    const user = await makeUser(f);
    const before = (await list()).length;
    await link(a.id, user.primaryEmail);
    expect((await list()).length).toBe(before);
    expect((await send('PUT', linkPath(a.id), { email: user.primaryEmail }, {})).status).toBe(401);
    expect(
      (await send('PUT', linkPath(a.id), { email: user.primaryEmail }, kit.fake.apiKey())).status,
    ).toBe(401);
  });

  it('refuses a sandbox org before it looks the email up', async () => {
    const a = await makeScanStaff(f, { orgId });
    const user = await makeUser(f);
    await withoutTrigger(env.DB, 'orgs_kind_immutable', () =>
      run(env.DB, "UPDATE orgs SET kind = 'developer' WHERE id = ?", [orgId]),
    );
    for (const email of [user.primaryEmail, 'nobody@example.test']) {
      const res = await send('PUT', linkPath(a.id), { email }, kit.admin('test'));
      expect(res.status).toBe(409);
      expect(await codeOf(res)).toBe('SCAN_STAFF_LINK_ORG');
    }
    expect((await rowOf(a.id))?.user_id).toBeNull();
  });

  it('refuses a personal org the same way', async () => {
    const a = await makeScanStaff(f, { orgId });
    const user = await makeUser(f);
    await withoutTrigger(env.DB, 'orgs_personal_fixed', () =>
      run(env.DB, 'UPDATE orgs SET personal_user_id = ? WHERE id = ?', [user.id, orgId]),
    );
    for (const email of [user.primaryEmail, 'nobody@example.test']) {
      const res = await link(a.id, email);
      expect(res.status).toBe(409);
      expect(await codeOf(res)).toBe('SCAN_STAFF_LINK_ORG');
    }
    expect((await rowOf(a.id))?.user_id).toBeNull();
  });

  it('refuses a lost race on link and on unlink with the changed code', async () => {
    const a = await makeScanStaff(f, { orgId });
    const user = await makeUser(f);
    const other = await makeUser(f);
    const realDb = env.DB;
    const racing = (sql: string) => {
      env.DB = new Proxy(realDb, {
        get(target, key) {
          if (key !== 'batch') return (target[key as 'prepare'] as () => unknown).bind(target);
          return async (statements: D1PreparedStatement[]) => {
            env.DB = realDb;
            await realDb.prepare(sql).bind(other.id, a.id).run();
            return realDb.batch(statements);
          };
        },
      });
    };
    racing('UPDATE scan_staff SET user_id = ? WHERE id = ?');
    let res = await link(a.id, user.primaryEmail);
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('SCAN_STAFF_CHANGED');
    expect((await rowOf(a.id))?.user_id).toBe(other.id);
    await run(env.DB, 'UPDATE scan_staff SET user_id = ? WHERE id = ?', [user.id, a.id]);
    racing('UPDATE scan_staff SET user_id = ? WHERE id = ?');
    res = await send('DELETE', linkPath(a.id));
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('SCAN_STAFF_CHANGED');
    expect((await rowOf(a.id))?.user_id).toBe(other.id);
  });

  it('returns the link on create and update', async () => {
    const a = await makeScanStaff(f, { orgId });
    const user = await makeUser(f);
    await link(a.id, user.primaryEmail);
    const res = await send('PATCH', itemPath(a.id), { name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { link: { userId: string } | null }).link?.userId).toBe(user.id);
  });
});
