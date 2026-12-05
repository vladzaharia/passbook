import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { mailPinOnlyOff, mailPinOrgCap } from './pin-only-notice.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});
const sent = () => rk.mail.filter((m) => m.subject.includes('PIN-only'));

describe('the PIN-only lockout mail', () => {
  it('goes to the org admins once a day, however often it is asked for', async () => {
    const { orgId, email } = await rk.org();
    await mailPinOnlyOff(rk.kit.ctx, orgId);
    await mailPinOnlyOff(rk.kit.ctx, orgId);
    expect(sent().map((m) => m.to)).toEqual([email]);
    expect(sent()[0]?.text).not.toMatch(/\d{6}/);
    rk.kit.clock.advance(24 * 3_600_000);
    await mailPinOnlyOff(rk.kit.ctx, orgId);
    expect(sent()).toHaveLength(2);
  });

  it('mails the org cap alert at once, once a day', async () => {
    const { orgId, email } = await rk.org();
    await mailPinOrgCap(rk.kit.ctx, orgId);
    await mailPinOrgCap(rk.kit.ctx, orgId);
    const cap = rk.mail.filter((m) => m.subject.includes('Many wrong PINs'));
    expect(cap.map((m) => m.to)).toEqual([email]);
    expect(cap[0]?.text).toContain('Correct PINs still work');
  });

  it('sends nothing for a developer org', async () => {
    const { kit } = rk;
    const dev = await makeOrg(kit.fx, { kind: 'developer' });
    const admin = await makeUser(kit.fx);
    const invitationId = kit.fx.ids.id();
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invitationId,
        dev.id,
        admin.primaryEmail,
        '["org_admin"]',
        kit.fx.ids.token(),
        now,
        now + 3_600_000,
        now,
      ],
    );
    await run(
      kit.env.DB,
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [kit.fx.ids.id(), dev.id, admin.id, invitationId, '["org_admin"]', now],
    );
    await mailPinOnlyOff(kit.ctx, dev.id);
    await mailPinOrgCap(kit.ctx, dev.id);
    expect(rk.mail.filter((m) => m.to === admin.primaryEmail)).toHaveLength(0);
  });
});
