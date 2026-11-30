import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fixtures, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const HOUR = 3600_000;
async function person(roles: ('admin' | 'user')[], authTime?: number) {
  const user = await makeUser(f());
  const s = await makeSession(f(), {
    userId: user.id,
    roles,
    ...(authTime === undefined ? {} : { authTime }),
  });
  return { user, headers: s.headers };
}
const asAdmin = (id: string) =>
  run(h.env.DB, 'UPDATE users SET last_roles = \'["admin","user"]\' WHERE id = ?', [id]);
const patch = (id: string, headers: Record<string, string>, status: string) =>
  h.call(`/api/v1/users/${id}`, { method: 'PATCH', headers, json: { status } });

describe('disabling a platform admin', () => {
  it('needs a recent sign-in; a plain user does not', async () => {
    const stale = await person(['admin', 'user'], h.clock.now() - 3 * HOUR);
    const fresh = await person(['admin', 'user']);
    const other = await makeUser(f());
    await asAdmin(other.id);
    await asAdmin(fresh.user.id);
    await expectProblem(await patch(other.id, stale.headers, 'disabled'), 403, 'STEP_UP_REQUIRED');
    const plain = await makeUser(f());
    expect((await patch(plain.id, stale.headers, 'disabled')).status).toBe(200);
    expect((await patch(other.id, fresh.headers, 'disabled')).status).toBe(200);
  });

  it('refuses the last enabled platform admin', async () => {
    const caller = await person(['admin', 'user']);
    const only = await makeUser(f());
    await run(h.env.DB, "UPDATE users SET last_roles = '[]'");
    await asAdmin(only.id);
    await expectProblem(
      await patch(only.id, caller.headers, 'disabled'),
      409,
      'LAST_PLATFORM_ADMIN',
    );
    const second = await makeUser(f());
    await asAdmin(second.id);
    expect((await patch(only.id, caller.headers, 'disabled')).status).toBe(200);
  });

  it('refuses the break-glass user', async () => {
    const caller = await person(['admin', 'user']);
    const glass = await makeUser(f());
    await asAdmin(glass.id);
    await asAdmin(caller.user.id);
    await run(
      h.env.DB,
      "INSERT INTO auth_identities (provider, subject, user_id, created_at) VALUES ('breakglass', ?, ?, 0)",
      [`bg-${glass.id}`, glass.id],
    );
    await expectProblem(await patch(glass.id, caller.headers, 'disabled'), 409, 'BREAK_GLASS_USER');
  });
});

describe('email removal and primary change', () => {
  it('need a recent sign-in and audit a digest of the address, never the address', async () => {
    const stale = await person(['admin', 'user'], h.clock.now() - 3 * HOUR);
    const fresh = await person(['admin', 'user']);
    const user = await makeUser(f());
    const extra = `extra-${user.id}@example.test`;
    await run(
      h.env.DB,
      "INSERT INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, 'magic_link', 0)",
      [extra, user.id],
    );
    const path = `/api/v1/users/${user.id}/emails/${encodeURIComponent(extra)}`;
    await expectProblem(
      await h.call(`${path}/primary`, { method: 'POST', headers: stale.headers }),
      403,
      'STEP_UP_REQUIRED',
    );
    await expectProblem(
      await h.call(path, { method: 'DELETE', headers: stale.headers }),
      403,
      'STEP_UP_REQUIRED',
    );
    expect(
      (await h.call(`${path}/primary`, { method: 'POST', headers: fresh.headers })).status,
    ).toBe(200);
    await run(h.env.DB, 'UPDATE users SET primary_email = ? WHERE id = ?', [
      user.primaryEmail,
      user.id,
    ]);
    expect((await h.call(path, { method: 'DELETE', headers: fresh.headers })).status).toBe(200);
    const rows = await h.env.DB.prepare(
      "SELECT action, detail FROM audit_log WHERE target_id = ? AND action IN ('user.email_primary','user.email_remove')",
    )
      .bind(user.id)
      .all<{ action: string; detail: string }>();
    expect(rows.results.map((r) => r.action).sort()).toEqual([
      'user.email_primary',
      'user.email_remove',
    ]);
    for (const r of rows.results) {
      expect(r.detail).toMatch(/"emailId":"[0-9a-f]{32}"/);
      expect(r.detail).not.toContain(extra);
    }
    expect(await first(h.env.DB, 'SELECT 1 FROM user_emails WHERE email = ?', [extra])).toBeNull();
  });
});
