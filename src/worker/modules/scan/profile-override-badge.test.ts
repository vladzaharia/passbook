import { expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { ScanApprovalReceiptsSchema } from '../../../shared/contracts/scan-badges.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { hashBadgePin } from './staff-pin-hash.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { key } from './test-kit.ts';

it.each(['current', 'revoked'] as const)(
  'requires the manager badge and personal PIN on the requesting device (%s)',
  async (permissionState) => {
    const f = await fixture(true, true);
    const requester = await first<{ staff_id: string }>(
      f.db,
      'SELECT staff_id FROM scanners WHERE id=?',
      [f.scanner.id],
    );
    if (!requester) throw new Error('Missing staff');
    await run(
      f.db,
      "INSERT INTO settings (scope,key,value,updated_at) VALUES (?, 'scan.badges.enabled', 'true', 1)",
      [`org:${f.pass.orgId}`],
    );
    expect(
      (
        await f.kit.post(f.scanner.headers, '/staff', {
          staffId: requester.staff_id,
          pin: '467258',
        })
      ).status,
    ).toBe(200);
    await run(
      f.db,
      "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
      [f.pass.orgId, requester.staff_id],
    );
    const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
    if (step.step !== 'review') throw new Error('Expected review');
    await f.decide('decline');
    const start = await f.kit.post(f.scanner.headers, '/approvals/override', {
      kind: 'profile',
      request: { attemptId: step.request.attemptId, idempotencyKey: key() },
    });
    expect(start.status, await start.clone().text()).toBe(200);
    const { challenge } = (await start.json()) as { challenge: string };
    const manager = await makeScanStaff(f.kit.fx, {
      orgId: f.pass.orgId,
      role: 'manager',
      pin: '937254',
    });
    await run(
      f.db,
      'UPDATE scan_staff SET badge_pin_hash=?,badge_pin_set_at=1,badge_pin_mac_version=1 WHERE id=?',
      [await hashBadgePin(f.kit.env, manager.id, '482913'), manager.id],
    );
    await run(
      f.db,
      "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
      [f.pass.orgId, manager.id],
    );
    const badge = await f.kit.scanPass(f.tpl, {}, { mode: 'test' });
    const ks = await sunKeyset(f.kit, f.pass.orgId, { mode: 'test' });
    const uid = '04c30000112233';
    const enrolled = await enrolledSunTag(f.kit, ks, uid, badge, 5);
    f.kit.clock.advance(1000);
    const badgeId = f.ctx.ids.id();
    await run(
      f.db,
      "INSERT INTO scan_staff_badges(id,org_id,mode,staff_id,pass_id,created_at) VALUES (?,?,'test',?,?,?)",
      [badgeId, f.pass.orgId, manager.id, badge.id, f.ctx.clock.now()],
    );
    await run(
      f.db,
      "INSERT INTO scan_staff_badge_tags(badge_id,binding_id,org_id,mode,created_at) VALUES (?,?,?,'test',?)",
      [badgeId, enrolled.bindingId, f.pass.orgId, f.ctx.clock.now()],
    );
    const endpoint = `/approvals/override/${challenge}`;
    const other = await f.device(f.ctx.ids.id());
    expect(
      (
        await f.kit.post(other.headers, endpoint, {
          read: { tag: await sunTap(ks, uid, 6), method: 'nfc' },
        })
      ).status,
    ).toBe(400);
    const read = await f.kit.post(f.scanner.headers, endpoint, {
      read: { tag: await sunTap(ks, uid, 7), method: 'nfc' },
    });
    expect(read.status, await read.clone().text()).toBe(401);
    expect(await read.json()).toMatchObject({ code: 'BADGE_PIN_REQUIRED', challenge });
    expect(
      (await f.kit.post(f.scanner.headers, endpoint, { challenge, pin: '000000' })).status,
    ).toBe(400);
    if (permissionState === 'revoked') {
      await run(
        f.db,
        'UPDATE profile_desk_permissions SET may_open=0, revision=revision+1 WHERE org_id=? AND staff_id=?',
        [f.pass.orgId, manager.id],
      );
      const refused = await f.kit.post(f.scanner.headers, endpoint, { challenge, pin: '482913' });
      expect(refused.status).not.toBe(200);
      expect(
        (
          await first<{ state: string }>(f.db, 'SELECT state FROM scan_overrides WHERE id=?', [
            challenge,
          ])
        )?.state,
      ).not.toBe('granted');
      return;
    }
    const approved = await f.kit.post(f.scanner.headers, endpoint, { challenge, pin: '482913' });
    expect(approved.status, await approved.clone().text()).toBe(200);
    expect(await approved.json()).toMatchObject({ overrideId: challenge });
    const path = '/approvals/receipts';
    const mine = await f.kit.post(other.headers, '/staff', { staffId: manager.id, pin: '937254' });
    expect(mine.status).toBe(200);
    const receipts = await f.kit.get(other.headers, path);
    expect(receipts.status).toBe(200);
    const { items } = ScanApprovalReceiptsSchema.parse(await receipts.json());
    expect(items).toMatchObject([
      {
        id: challenge,
        passLabel: null,
        outcome: 'granted',
        summary: {
          action: 'one pass review',
          profileActionId: 'check_in',
          holder: null,
          reason: null,
        },
      },
    ]);
    const desk = await f.kit.get(f.scanner.headers, path);
    expect(ScanApprovalReceiptsSchema.parse(await desk.json()).items).toEqual([]);
  },
);
