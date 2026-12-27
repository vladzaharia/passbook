import { expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { authorizeDeskHandoff, previewDeskHandoff } from '../people/desk-proof.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

it.each(['anonymous', 'account'] as const)(
  'returns only the canonical action after a %s refusal to a current kiosk manager',
  async (kind) => {
    const f = await fixture(true, true);
    const kiosk = await pairKiosk(f.kit, f.tpl, { direction: 'in' }, { mode: 'test' });
    await run(
      f.db,
      `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT ?,session_id,org_id,mode,'phone','phone','{}' FROM scanning_devices WHERE scanner_id=?`,
      [kiosk.id, f.scanner.id],
    );
    const post = (path: string, body: object) => f.kit.post(kiosk.headers, path, body);
    const guest = await post('/profile-checks', { ...f.body, actionId: 'auto' });
    const step = ProfilePreflightResultSchema.parse(await guest.json());
    if (step.step !== 'review') throw new Error('Expected guest review');
    const attemptId = step.request.attemptId;
    expect((await post('/kiosk/staff/profile-attempt/action', { attemptId })).status).toBe(403);
    if (kind === 'anonymous') {
      expect(
        (
          await post(`/profile-checks/${attemptId}/customer`, {
            operation: 'decline',
            termsDigest: step.request.termsDigest,
          })
        ).status,
      ).toBe(200);
    } else {
      await f.decide('decline');
    }
    const manager = await makeScanStaff(f.kit.fx, {
      orgId: f.pass.orgId,
      role: 'manager',
      pin: '937254',
    });
    const badge = await f.kit.scanPass(f.tpl, {}, { mode: 'test' });
    const badgeId = f.ctx.ids.id();
    const now = f.ctx.clock.now();
    await run(
      f.db,
      "INSERT INTO scan_staff_badges(id,org_id,mode,staff_id,pass_id,created_at) VALUES (?,?,'test',?,?,?)",
      [badgeId, f.pass.orgId, manager.id, badge.id, now],
    );
    const facts = await first<{
      auth_epoch: number;
      credential_generation: number;
      lifecycle_generation: number;
    }>(
      f.db,
      'SELECT s.auth_epoch,p.credential_generation,p.lifecycle_generation FROM scan_staff s JOIN passes p ON p.id=? WHERE s.id=?',
      [badge.id, manager.id],
    );
    if (!facts) throw new Error('Missing manager facts');
    await run(
      f.db,
      `UPDATE scanners SET staff_id=?,staff_since=?,staff_seen_at=?,staff_confirmed_at=?,staff_auth_epoch=?,staff_via='badge',staff_pin_kind='personal',staff_factor='rolling',staff_level='high',staff_badge_id=?,staff_badge_credential_generation=?,staff_badge_lifecycle_generation=? WHERE id=?`,
      [
        manager.id,
        now,
        now,
        now,
        facts.auth_epoch,
        badgeId,
        facts.credential_generation,
        facts.lifecycle_generation,
        kiosk.id,
      ],
    );
    expect((await post('/kiosk/staff/profile-attempt/action', { attemptId })).status).toBe(404);
    await run(
      f.db,
      "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
      [f.pass.orgId, manager.id],
    );
    const challenge = await post('/kiosk/staff/profile-desk/challenge', {
      attemptId,
      idempotencyKey: key(),
    });
    expect(challenge.status, await challenge.clone().text()).toBe(200);
    const issued = (await challenge.json()) as { challengeId: string; locator: string };
    const preview = await previewDeskHandoff(
      f.ctx,
      f.owner.principal,
      f.request.id,
      issued.locator,
    );
    await authorizeDeskHandoff(f.ctx, f.owner.principal, f.request.id, {
      locator: issued.locator,
      challengeId: preview.challengeId,
      expectedRevision: preview.requestRevision,
      noticeDigest: preview.noticeDigest,
    });
    if (kind === 'anonymous') {
      const check = await first<{ n: number }>(
        f.db,
        'SELECT count(*) AS n FROM profile_checks WHERE suppressed=1 AND subject_id=(SELECT subject_id FROM profile_relationships WHERE pass_id=?)',
        [f.pass.id],
      );
      expect(check?.n).toBe(0);
    }
    const response = await post('/kiosk/staff/profile-attempt/action', { attemptId });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toEqual({ actionId: 'check_in' });
    expect(
      (await post('/kiosk/staff/profile-attempt/action', { attemptId: f.ctx.ids.id() })).status,
    ).toBe(404);
    Object.assign(f.kit.env, { PROFILE_VIEWS_ENABLED: '0' });
    expect((await post('/kiosk/staff/profile-attempt/action', { attemptId })).status).toBe(404);
    Object.assign(f.kit.env, { PROFILE_VIEWS_ENABLED: '1' });
    await run(
      f.db,
      "UPDATE scanners SET staff_pin_kind='staff',updated_at=updated_at+1 WHERE id=?",
      [kiosk.id],
    );
    expect((await post('/kiosk/staff/profile-attempt/action', { attemptId })).status).toBe(403);
    await run(
      f.db,
      "UPDATE scanners SET staff_pin_kind='personal',config_epoch=config_epoch+1,updated_at=updated_at+1 WHERE id=?",
      [kiosk.id],
    );
    expect((await post('/kiosk/staff/profile-attempt/action', { attemptId })).status).toBe(404);
    await run(f.db, 'UPDATE scanners SET paused_at=? WHERE id=?', [now, kiosk.id]);
    expect((await post('/kiosk/staff/profile-attempt/action', { attemptId })).status).toBe(409);
  },
);
