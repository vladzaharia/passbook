import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeScanner, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { auditStmt } from '../audit/repo.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { dailyPinDigest } from './pin-digest.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});

describe('the daily PIN digest', () => {
  it('names the person and the scanner, once a day per org', async () => {
    const { kit } = rk;
    const { orgId, email } = await rk.org();
    const person = await makeScanStaff(kit.fx, { orgId, name: 'Dana Digest', pin: '482917' });
    const scanner = await makeScanner(kit.fx, { orgId });
    const db = kit.env.DB;
    await db.batch(
      ['scan_staff.pin_shared', 'scan_staff.pin_self_reset'].map((action) =>
        auditStmt(db, kit.ctx, {
          orgId,
          actorType: 'scanner',
          actorId: scanner.id,
          action,
          targetType: 'scan_staff',
          targetId: person.id,
        }),
      ),
    );
    kit.clock.advance(24 * 3_600_000);
    await dailyPinDigest(kit.ctx);
    await dailyPinDigest(kit.ctx);
    const sent = rk.mail.filter((m) => m.subject.includes('PIN activity'));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(email);
    expect(sent[0]?.text).toContain('Dana Digest');
    expect(sent[0]?.text).toContain(`seen on Scanner`);
    expect(sent[0]?.text).not.toMatch(/\b\d{6}\b/);
  });

  it('sends nothing for a developer org', async () => {
    const { kit } = rk;
    const dev = await makeOrg(kit.fx, { kind: 'developer' });
    const orgId = dev.id;
    const admin = await makeUser(kit.fx);
    const invitationId = kit.fx.ids.id();
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invitationId,
        orgId,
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
      [kit.fx.ids.id(), orgId, admin.id, invitationId, '["org_admin"]', now],
    );
    const person = await makeScanStaff(kit.fx, { orgId, name: 'Dev Dana', pin: '482918' });
    const scanner = await makeScanner(kit.fx, { orgId, mode: 'test' });
    const db = kit.env.DB;
    await db.batch([
      auditStmt(db, kit.ctx, {
        orgId,
        actorType: 'scanner',
        actorId: scanner.id,
        action: 'scan_staff.pin_shared',
        targetType: 'scan_staff',
        targetId: person.id,
      }),
    ]);
    kit.clock.advance(24 * 3_600_000);
    await dailyPinDigest(kit.ctx);
    expect(rk.mail.filter((m) => m.to === admin.primaryEmail)).toHaveLength(0);
  });
});
