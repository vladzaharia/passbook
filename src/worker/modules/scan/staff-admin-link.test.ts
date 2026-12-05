import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { all, first } from '../../platform/db.ts';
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
});
