import { expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

it('opens one private manager approval for the current declined attempt', async () => {
  const f = await fixture(true, true);
  const staff = await first<{ staff_id: string }>(
    f.db,
    'SELECT staff_id FROM scanners WHERE id=?',
    [f.scanner.id],
  );
  if (!staff) throw new Error('Missing staff');
  await run(
    f.db,
    "INSERT INTO profile_desk_permissions(org_id,mode,staff_id,may_open,may_reset,may_skip,revision) VALUES (?,'test',?,1,1,1,1)",
    [f.pass.orgId, staff.staff_id],
  );
  await run(
    f.db,
    "INSERT INTO settings (scope,key,value,updated_at) VALUES (?, 'scan.badges.enabled', 'true', 1)",
    [`org:${f.pass.orgId}`],
  );
  expect(
    (await f.kit.post(f.scanner.headers, '/staff', { staffId: staff.staff_id, pin: '467258' }))
      .status,
  ).toBe(200);
  const step = ProfilePreflightResultSchema.parse(
    await (await f.preflight(f.scanner.headers, { ...f.body, actionId: 'auto' })).json(),
  );
  if (step.step !== 'review') throw new Error('Expected a review');
  await f.decide('decline');
  const input = {
    kind: 'profile',
    request: { attemptId: step.request.attemptId, idempotencyKey: key() },
  };
  const firstResponse = await f.kit.post(f.scanner.headers, '/approvals/override', input);
  expect(firstResponse.status, await firstResponse.clone().text()).toBe(200);
  const opened = (await firstResponse.json()) as {
    challenge: string;
    summary: { holder: string | null; action: string };
  };
  expect(opened.summary).toMatchObject({
    action: 'one pass review',
    profileActionId: 'check_in',
    holder: null,
    amount: null,
    max: null,
    reason: null,
  });
  expect(await (await f.kit.post(f.scanner.headers, '/approvals/override', input)).json()).toEqual(
    opened,
  );
  const associated = await first<{ state: string }>(
    f.db,
    'SELECT state FROM profile_override_approvals WHERE override_id=?',
    [opened.challenge],
  );
  expect(associated?.state).toBe('open');
  const other = await f.device(f.ctx.ids.id());
  expect((await f.kit.post(other.headers, '/approvals/override', input)).status).toBe(403);
});
