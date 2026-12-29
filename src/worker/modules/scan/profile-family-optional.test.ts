import { expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { firstUse } from '../people/first-use.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { linkBeneficiary } from '../people/service-relationships.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

async function pair(kind: 'email' | 'staff', askAt: 'when_added' | 'first_scan') {
  const f = await fixture(
    false,
    true,
    {
      allowedRequired: [false],
      ...(kind === 'email'
        ? {
            purpose: 'visit_receipt',
            audienceId: 'beneficiary',
            audience: 'Beneficiary',
            channel: 'email_delivery',
            assurance: 'endpoint',
            outputs: ['email'],
          }
        : { outputs: ['city'] }),
    },
    undefined,
    { askAt },
  );
  const { ctx, db, kit, owner, scanner, tpl } = f;
  const job = createJobContext(kit.env, 'profile.first_use', { clock: kit.clock });
  const other = await kit.scanPass(
    tpl,
    {},
    { mode: 'test', holderEmail: owner.owner.primary_email },
  );
  await run(
    db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
      family_id,action,required,ask_at,terms_json,created_at)
     SELECT ?,org_id,mode,?,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,?
     FROM pass_profile_policies WHERE pass_id=?`,
    [ctx.ids.id(), other.id, ctx.clock.now(), f.pass.id],
  );
  await linkBeneficiary(
    ctx,
    owner.principal,
    other.id,
    {
      mode: 'test',
      ownerGeneration: other.ownerGeneration,
      expectedUserId: owner.owner.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const request = await first<{ id: string }>(
    db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [other.id],
  );
  if (!request) throw new Error('Missing second request');
  async function visit(passId: string) {
    const res = await kit.post(scanner.headers, '/actions', {
      ...f.body,
      input: { method: 'camera', code: await kit.codeOf(passId) },
      idempotencyKey: key(),
      clientTs: ctx.clock.now(),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const result = await res.json<{ kind: string; scanId: string; optionalView?: boolean }>();
    expect(result.kind).toBe('ok');
    return result;
  }
  function pass(passId: string, requestId: string) {
    return {
      async decide(operation: 'accept' | 'withdraw' | 'decline') {
        const { revision, noticeDigest } = await profileDecisionNotice(
          ctx,
          owner.principal,
          requestId,
        );
        await decideProfileRequest(
          ctx,
          owner.principal,
          requestId,
          { operation, expectedRevision: revision, noticeDigest },
          key(),
        );
      },
      scan: () => visit(passId),
      async receipt() {
        await firstUse(job, f.pass.orgId, passId);
        return first(db, 'SELECT scan_id,status FROM profile_deliveries WHERE request_id=?', [
          requestId,
        ]);
      },
      async view() {
        const visit = await this.scan();
        expect(visit.optionalView).toBe(true);
        const result = await kit.post(scanner.headers, `/profile-checks/${visit.scanId}/view`, {
          operation: 'optional',
        });
        expect(await result.json()).toMatchObject({
          step: 'display',
          outputs: [{ output: 'city' }],
        });
      },
    };
  }
  return { a: pass(f.pass.id, f.request.id), b: pass(other.id, request.id) };
}

it.each(['when_added', 'first_scan'] as const)(
  'delivers each separately approved receipt (%s)',
  async (askAt) => {
    const { a, b } = await pair('email', askAt);
    await a.decide('accept');
    await b.decide('accept');
    const first = await a.scan();
    const second = await b.scan();
    expect(await a.receipt()).toEqual({ scan_id: first.scanId, status: 'captured' });
    expect(await b.receipt()).toEqual({ scan_id: second.scanId, status: 'captured' });
  },
);

it.each(['decline', 'withdraw'] as const)(
  'keeps the approved receipt after a second pass chooses %s',
  async (operation) => {
    const { a, b } = await pair('email', 'first_scan');
    await a.decide('accept');
    if (operation === 'withdraw') await b.decide('accept');
    await b.decide(operation);
    const visit = await a.scan();
    expect(await b.scan()).not.toHaveProperty('receiptOffer');
    expect(await a.receipt()).toEqual({ scan_id: visit.scanId, status: 'captured' });
    expect(await b.receipt()).toBeNull();
  },
);

it.each(['accept', 'decline', 'withdraw'] as const)(
  'keeps the approved staff view after a second pass chooses %s',
  async (operation) => {
    const { a, b } = await pair('staff', 'when_added');
    await a.decide('accept');
    if (operation === 'withdraw') await b.decide('accept');
    await b.decide(operation);
    await a.view();
    if (operation === 'accept') await b.view();
    else expect(await b.scan()).not.toHaveProperty('optionalView');
  },
);

it('does not turn one pass approval into permission for another pass', async () => {
  const { a, b } = await pair('email', 'first_scan');
  await a.decide('accept');
  expect(await b.scan()).toMatchObject({ receiptOffer: true });
  expect(await b.receipt()).toBeNull();
  await b.decide('decline');
  expect(await b.receipt()).toBeNull();
});

it('suppresses a new family offer after a refusal without granting either visit', async () => {
  const { a, b } = await pair('email', 'first_scan');
  await b.decide('decline');
  expect(await a.scan()).not.toHaveProperty('receiptOffer');
  expect(await a.receipt()).toBeNull();
});
