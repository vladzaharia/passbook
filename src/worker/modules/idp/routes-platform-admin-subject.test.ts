import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeSession } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { admin, f, installOpsRig, rig, start } from './ops-test-fixtures.ts';

installOpsRig();

const url = (id: string) =>
  `/api/v1/platform/idp/groups/platform_admin/members/${id}?group=remove_external`;
const inGroup = (subject: string) => rig.idp.accounts.get(subject)?.roles.has('platform_admin');

async function caller() {
  const a = await admin();
  const subject = `sub-${a.user.id}`;
  await run(
    rig.h.env.DB,
    "INSERT INTO auth_identities (provider, subject, user_id, created_at, last_used_at) VALUES ('pocketid', ?, ?, 0, 1)",
    [subject, a.user.id],
  );
  await run(
    rig.h.env.DB,
    "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, 0)",
    [f().ids.id(), a.user.id, a.user.id],
  );
  rig.idp.addAccount(subject, { class: 'linked' });
  return a;
}

/** A Polaris ID account in the admin group with no PassBook user. */
function unlinked(subject = 'sub-nobody') {
  rig.idp.addAccount(subject, { class: 'linked' });
  rig.idp.accounts.get(subject)?.roles.add('platform_admin');
  return subject;
}

describe('remove an admin that has no PassBook account, by subject', () => {
  it('takes the account out of the group and audits it', async () => {
    const c = await caller();
    const subject = unlinked();
    const res = await start(url(subject), 'DELETE', c.headers);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: subject, platformAdmin: false, group: 'none' });
    expect(inGroup(subject)).toBe(false);
    expect(
      await first(
        rig.h.env.DB,
        "SELECT id FROM audit_log WHERE action = 'idp.remove_external' AND target_type = 'subject' AND target_id = ?",
        [subject],
      ),
    ).not.toBeNull();
  });

  it('answers 404 for a subject that is not in the group, before spending a removal', async () => {
    const c = await caller();
    const subject = unlinked();
    await start(url(subject), 'DELETE', c.headers);
    await expectProblem(await start(url(subject), 'DELETE', c.headers), 404, 'MEMBER_NOT_FOUND');
    for (let i = 0; i < 5; i++)
      await expectProblem(
        await start(url('sub-ghost'), 'DELETE', c.headers),
        404,
        'MEMBER_NOT_FOUND',
      );
    const other = unlinked('sub-other');
    expect((await start(url(other), 'DELETE', c.headers)).status).toBe(200);
  });

  it('maps a Polaris ID refusal to its own code, not 503', async () => {
    const c = await caller();
    const subject = unlinked();
    rig.idp.failNext('IDP_REFUSED', 'setProtectedMember');
    await expectProblem(await start(url(subject), 'DELETE', c.headers), 403, 'IDP_REFUSED');
    expect(inGroup(subject)).toBe(true);
  });

  it('refuses a pinned subject', async () => {
    const c = await caller();
    const subject = unlinked('sub-pinned');
    (rig.h.env as { OIDC_PLATFORM_ADMIN_SUBJECTS?: string }).OIDC_PLATFORM_ADMIN_SUBJECTS = subject;
    try {
      await expectProblem(await start(url(subject), 'DELETE', c.headers), 409, 'IDP_ADMIN_PINNED');
      expect(inGroup(subject)).toBe(true);
    } finally {
      (rig.h.env as { OIDC_PLATFORM_ADMIN_SUBJECTS?: string }).OIDC_PLATFORM_ADMIN_SUBJECTS = '';
    }
  });

  it('needs a person with step-up', async () => {
    const c = await caller();
    const subject = unlinked();
    const stale = await makeSession(f(), {
      userId: c.user.id,
      roles: ['admin', 'user'],
      authTime: rig.h.clock.now() - 3 * 3600_000,
    });
    const res = await start(url(subject), 'DELETE', stale.headers);
    expect(res.status).toBe(403);
    expect(inGroup(subject)).toBe(true);
  });

  it('does nothing without group=remove_external', async () => {
    const c = await caller();
    const subject = unlinked();
    const res = await start(
      `/api/v1/platform/idp/groups/platform_admin/members/${subject}`,
      'DELETE',
      c.headers,
    );
    expect(res.status).toBeLessThan(500);
    expect(inGroup(subject)).toBe(true);
  });
});
