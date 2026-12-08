import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MockOidc } from '../../../../test/mock-oidc/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { h, member, org, setup, teardown } from '../api-keys/test-kit.ts';
import { grantPlatformAdmin } from '../auth/test-support.ts';
import {
  enableSso,
  IDP_A,
  idp,
  invite,
  orgSignIn,
  orgSsoSessions,
  restoreIdps,
} from './sign-in-kit.ts';

let mock: MockOidc;
let slug: string;

beforeEach(async () => {
  await setup();
  mock = await idp(IDP_A);
  ({ slug } = await enableSso());
});
afterEach(() => {
  restoreIdps();
  teardown();
});

const go = (sub: string, email: string, extra: object = {}) =>
  orgSignIn(mock, IDP_A, new Map(), { sub, email, ...extra }, slug);
const audits = (action: string) =>
  all<{ actor_id: string; detail: string }>(
    h.env.DB,
    'SELECT actor_id, detail FROM audit_log WHERE org_id = ? AND action = ?',
    [org.id, action],
  );

describe('org sign-on linking', () => {
  it('signs a member in, links the subject once and mails the first link', async () => {
    const m = await member('read_only');
    const { res } = await go('sub-1', m.user.primaryEmail);
    expect(res.status).toBe(302);
    const row = await first<{ scope_org_id: string; roles: string; amr: string }>(
      h.env.DB,
      "SELECT scope_org_id, roles, amr FROM sessions WHERE user_id = ? AND amr = 'org_sso'",
      [m.user.id],
    );
    expect(row).toMatchObject({ scope_org_id: org.id, roles: '["user"]' });
    expect((await audits('org_sso.linked')).length).toBe(1);
    expect(h.mail.some((x) => x.to === m.user.primaryEmail)).toBe(true);

    const mails = h.mail.length;
    const again = await go('sub-1', m.user.primaryEmail);
    expect(again.res.status).toBe(302);
    expect((await orgSsoSessions(m.user.id))?.n).toBe(2);
    expect((await audits('org_sso.linked')).length).toBe(1);
    expect(h.mail.length).toBe(mails);
  });

  it('refuses an address the org does not reach and writes nothing', async () => {
    const { res } = await go('sub-x', 'stranger@example.com');
    expect(res.status).toBe(403);
    expect((await orgSsoSessions())?.n).toBe(0);
    expect(
      await first(h.env.DB, "SELECT 1 FROM users WHERE primary_email = 'stranger@example.com'"),
    ).toBeNull();
    expect(
      await first(h.env.DB, 'SELECT 1 FROM org_sso_identities WHERE org_id = ?', [org.id]),
    ).toBeNull();
  });

  it('makes an account only for an address an open invitation names', async () => {
    await invite('new.hire@example.com');
    const { res } = await go('sub-new', 'new.hire@example.com');
    expect(res.status).toBe(302);
    const user = await first<{ id: string }>(
      h.env.DB,
      "SELECT id FROM users WHERE primary_email = 'new.hire@example.com'",
    );
    expect(user).not.toBeNull();
    expect((await orgSsoSessions(user?.id))?.n).toBe(1);
  });

  it('refuses a second subject for a person already linked', async () => {
    const m = await member('read_only');
    expect((await go('sub-1', m.user.primaryEmail)).res.status).toBe(302);
    const { res } = await go('sub-2', m.user.primaryEmail);
    expect(res.status).toBe(409);
    expect((await orgSsoSessions(m.user.id))?.n).toBe(1);
    expect((await audits('org_sso.refused')).map((a) => a.detail).join()).toContain(
      'ORG_SSO_IDENTITY_CONFLICT',
    );
  });

  it('refuses a platform admin', async () => {
    const m = await member('read_only');
    await grantPlatformAdmin(h.env.DB, m.user.id);
    const { res } = await go('sub-a', m.user.primaryEmail);
    expect(res.status).toBe(403);
    expect((await orgSsoSessions(m.user.id))?.n).toBe(0);
    expect((await audits('org_sso.refused')).map((a) => a.detail).join()).toContain(
      'ORG_SSO_ADMIN_REFUSED',
    );
  });

  it('refuses an address the provider did not verify', async () => {
    const m = await member('read_only');
    const { res } = await go('sub-u', m.user.primaryEmail, { emailVerified: false });
    expect(res.status).toBe(403);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('refuses an email domain the org has not verified', async () => {
    const m = await member('read_only');
    await run(h.env.DB, "UPDATE users SET primary_email = 'a@elsewhere.com' WHERE id = ?", [
      m.user.id,
    ]);
    const { res } = await go('sub-d', 'a@elsewhere.com');
    expect(res.status).toBe(403);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('refuses a disabled user', async () => {
    const m = await member('read_only');
    await run(h.env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [m.user.id]);
    const { res } = await go('sub-z', m.user.primaryEmail);
    expect(res.status).toBe(403);
    expect((await orgSsoSessions())?.n).toBe(0);
  });
});
