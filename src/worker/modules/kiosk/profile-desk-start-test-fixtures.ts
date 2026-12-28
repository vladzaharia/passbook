import { expect } from 'vitest';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { assign } from '../people/card-only-test-fixtures.ts';
import { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

export type KioskDeskScenario =
  | 'basic_skip'
  | 'basic_save'
  | 'basic_view'
  | 'basic_stale'
  | 'skip'
  | 'save'
  | 'view'
  | 'too_early'
  | 'card_stale'
  | 'anonymous'
  | 'reset'
  | 'anonymous_reset'
  | 'reset_stale_origin'
  | 'reset_stale_target'
  | 'reset_early'
  | 'reset_stale_kiosk'
  | 'reset_expired'
  | 'reset_views_off'
  | 'wrong_role'
  | 'paused'
  | 'expired';

export async function startKioskDesk(kind: KioskDeskScenario) {
  const f = await protectedTap({
    deskSkip: { allowed: true, maxDurationSeconds: 300, notAfter: 2_000_000_000_000 },
    cardOnly: { maxDurationSeconds: 600, notAfter: 4_102_444_800_000 },
  });
  const basic = kind.startsWith('basic_') ? { uid: '04AABBCCDDEE99' } : undefined;
  if (basic) await assign(f, basic.uid);
  f.ctx.env.RL_REFRESH = fakeRateLimiter({ limit: 8 });
  const kiosk = await pairKiosk(f.kit, f.tpl, { direction: 'in' }, { mode: 'test' });
  await run(
    f.db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT ?,session_id,org_id,mode,'phone','phone','{}' FROM scanning_devices WHERE scanner_id=?`,
    [kiosk.id, f.scanner.id],
  );
  const post = (path: string, body: object) => f.kit.post(kiosk.headers, path, body);
  const preflight = await post('/profile-checks', { ...f.body, actionId: 'auto' });
  expect(preflight.status, await preflight.clone().text()).toBe(200);
  const guest = ProfilePreflightResultSchema.parse(await preflight.json());
  if (guest.step !== 'review') throw new Error('Expected review');
  if (kind === 'anonymous' || kind === 'anonymous_reset') {
    const decline = await post(`/profile-checks/${guest.request.attemptId}/customer`, {
      operation: 'decline',
      termsDigest: guest.request.termsDigest,
    });
    expect(decline.status, await decline.clone().text()).toBe(200);
  } else await f.decide('decline');
  const manager = await makeScanStaff(f.kit.fx, {
    orgId: f.pass.orgId,
    role: kind === 'wrong_role' ? 'desk' : 'manager',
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
  await run(
    f.db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,may_card,revision) VALUES (?,'test',?,1,1,1,1,1)",
    [f.pass.orgId, manager.id],
  );
  return { f, post, kiosk, basic, manager, badgeId, facts, now, guest };
}
