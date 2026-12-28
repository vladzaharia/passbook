import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { linkBeneficiary } from '../people/service-relationships.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { reviewed } from './profile-checks-fixture.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { RACE_GATE_WRITE } from './race-tags.ts';
import { key } from './test-kit.ts';

it.each(['once', 'ongoing'] as const)(
  'refuses a %s single admission if its own request is withdrawn at commit',
  async (use) => {
    const f = await reviewed(
      await fixture(true, true, {
        use,
        updates: use === 'once' ? 'reauthorize' : 'follow_updates',
      }),
    );
    expect((await f.outcome()).status).toBe(200);
    const notice = await profileDecisionNotice(f.ctx, f.owner.principal, f.request.id);
    const { result, fired } = await beforeBatch(
      f.kit.env,
      RACE_GATE_WRITE,
      () =>
        decideProfileRequest(
          f.ctx,
          f.owner.principal,
          f.request.id,
          {
            operation: 'withdraw',
            expectedRevision: notice.revision,
            noticeDigest: notice.noticeDigest,
          },
          key(),
        ),
      () => f.act(),
    );
    expect(fired).toBe(true);
    expect(result.status).not.toBe(200);
    expect(
      await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
    ).toEqual({ state: 'withdrawn' });
    expect(
      await first(f.db, 'SELECT closed FROM profile_view_outbox WHERE request_id=?', [
        f.request.id,
      ]),
    ).toEqual({ closed: 1 });
    expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
  },
);

it('keeps a one-visit single admission when a different pass declines its family', async () => {
  const f = await reviewed();
  expect((await f.outcome()).status).toBe(200);
  const source = await first<{ terms_json: string; policy_id: string; family_id: string }>(
    f.db,
    'SELECT terms_json,policy_id,family_id FROM pass_profile_policies WHERE pass_id=?',
    [f.pass.id],
  );
  if (!source) throw new Error('Missing policy');
  const other = await f.kit.scanPass(
    f.tpl,
    {},
    { mode: 'test', holderEmail: f.owner.owner.primary_email },
  );
  await run(
    f.db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
    family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',1,'when_added',?,?)`,
    [
      f.ctx.ids.id(),
      other.orgId,
      other.id,
      other.releaseId,
      source.policy_id,
      source.family_id,
      source.terms_json,
      f.ctx.clock.now(),
    ],
  );
  await linkBeneficiary(
    f.ctx,
    f.owner.principal,
    other.id,
    {
      mode: 'test',
      ownerGeneration: other.ownerGeneration,
      expectedUserId: f.owner.owner.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const second = await first<{ id: string }>(
    f.db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [other.id],
  );
  if (!second) throw new Error('Missing other request');
  const notice = await profileDecisionNotice(f.ctx, f.owner.principal, second.id);
  const { result, fired } = await beforeBatch(
    f.kit.env,
    RACE_GATE_WRITE,
    () =>
      decideProfileRequest(
        f.ctx,
        f.owner.principal,
        second.id,
        {
          operation: 'decline',
          expectedRevision: notice.revision,
          noticeDigest: notice.noticeDigest,
        },
        key(),
      ),
    () => f.act(),
  );
  expect(fired).toBe(true);
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ kind: 'ok' });
  expect(
    await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
  ).toEqual({ state: 'used' });
  expect(await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [second.id])).toEqual({
    state: 'declined',
  });
});
