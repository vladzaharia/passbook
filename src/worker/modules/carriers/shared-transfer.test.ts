import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { assign, desk, policy, uid } from '../people/card-only-test-fixtures.ts';
import { profileDecisionNotice } from '../people/decision.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { startScanCredentialTransfer } from '../scan/test-kit.ts';
import { cards } from './service.ts';
import { sharedFixture } from './verify-presentation-test-fixtures.ts';

it('fences the transferred pass and its reserved presentation without affecting another organization', async () => {
  const f = await sharedFixture();
  await f.register();
  const pair = await f.paired();
  const { a, b } = await pair.activate();
  await a.tenant.decide('decline');
  await b.tenant.decide('accept');
  const bBefore = await profileDecisionNotice(f.ctx, pair.holder, b.tenant.request.id);
  expect(bBefore.state).toBe('approved');
  const proof = await a.verify();
  const other = await profileOwner(f.ctx);
  await run(
    f.db,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [other.owner.primary_email, other.owner.id, f.ctx.clock.now()],
  );
  expect(
    (
      await startScanCredentialTransfer({ ctx: f.ctx }, a.tenant.pass.id, {
        target: { holderEmail: other.owner.primary_email, ownerUserId: other.owner.id },
      })
    ).state,
  ).toBe('completed');

  const stale = await a.tenant.preflight(a.tenant.scanner.headers, {
    ...a.tenant.body,
    input: { presentation: proof.presentation },
  });
  expect(stale.status).toBe(200);
  expect(await stale.json()).toEqual({ step: 'desk' });
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM scans WHERE pass_id=?', [a.tenant.pass.id]),
  ).toEqual({
    n: 0,
  });
  await expect(
    profileDecisionNotice(f.ctx, pair.holder, a.tenant.request.id),
  ).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    profileDecisionNotice(f.ctx, other.principal, a.tenant.request.id),
  ).rejects.toMatchObject({
    status: 404,
  });
  expect(await profileDecisionNotice(f.ctx, pair.holder, b.tenant.request.id)).toEqual(bBefore);
  expect((await cards(f.ctx, pair.holder, b.tenant.pass.id)).sharedCard).toBeDefined();
  expect(
    await first(f.db, 'SELECT pass_id FROM shared_sun_active_handles WHERE pass_id=?', [
      a.tenant.pass.id,
    ]),
  ).toBeNull();
  expect(
    await first(f.db, 'SELECT pass_id FROM shared_sun_active_handles WHERE pass_id=?', [
      b.tenant.pass.id,
    ]),
  ).toEqual({ pass_id: b.tenant.pass.id });
});

it('erases card-only data and closes beneficiary authority on an actual pass transfer', async () => {
  const f = await fixture(true, true, policy);
  await f.decide('decline');
  const assignment = await assign(f, uid);
  await (await desk(f)).save();
  expect((await startScanCredentialTransfer({ ctx: f.ctx }, f.pass.id)).state).toBe('completed');
  expect(
    await first(
      f.db,
      'SELECT ciphertext IS NULL AS erased,wrapped_dek IS NULL AS unwrapped FROM profile_card_details WHERE assignment_id=?',
      [assignment],
    ),
  ).toEqual({ erased: 1, unwrapped: 1 });
  await expect(profileDecisionNotice(f.ctx, f.owner.principal, f.request.id)).rejects.toMatchObject(
    {
      status: 404,
    },
  );
});
