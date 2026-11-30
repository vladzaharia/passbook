import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { act, kit, out } from './act-test-fixtures.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import {
  body,
  code,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { codeOf, grantScanMembership, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;

/** A request approved as an admin joined to a staff device: the decision names the user, no staff. */
async function approvedByAdmin(roles: Parameters<typeof grantScanMembership>[3] = ['org_admin']) {
  const t = await kit.scanTemplate('Admin redeem', { actions: [SET] });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  const answerer = await s.device('scan');
  await s.bind(answerer, 'manager');
  const input = codeOf(pass);
  const { request } = await body<{ request: Req }>(
    await raise(s.first.headers, {
      kind: 'approval',
      topic: 'act',
      act: {
        idempotencyKey: key(),
        actionId: 'tier',
        value: 'Gold',
        input,
        clientTs: kit.clock.now(),
      },
    }),
  );
  expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
    200,
  );
  const user = await makeUser(kit.fx);
  const membershipId = await grantScanMembership(kit.fx, kit.org.id, user.id, roles);
  await run(
    kit.env.DB,
    'UPDATE scan_help_requests SET decided_by_staff_id = NULL, decided_auth_epoch = NULL, decided_by_user_id = ? WHERE id = ?',
    [user.id, request.id],
  );
  const redeem = () =>
    act(s.first.headers, input, {
      actionId: 'tier',
      value: 'Gold',
      approval: { requestId: request.id },
    });
  return { request, redeem, user, membershipId };
}
const state = (id: string) =>
  first<{ state: string }>(kit.env.DB, 'SELECT state FROM scan_help_requests WHERE id = ?', [id]);

describe('redeeming a request an admin approved on a staff device', () => {
  it('the requester spends it while the admin still holds the role', async () => {
    const { request, redeem } = await approvedByAdmin();
    const res = await redeem();
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await out(res)).kind).toBe('ok');
    expect((await state(request.id))?.state).toBe('used');
  });

  it('an admin whose membership ended before the commit is refused by the SQL fence alone', async () => {
    const { request, redeem, membershipId } = await approvedByAdmin();
    const { result, fired } = await beforeBatch(
      kit.env,
      "SET state = 'used'",
      (db) =>
        run(db, 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [
          kit.clock.now(),
          membershipId,
        ]),
      () => redeem(),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(await code(result)).toBe('APPROVAL_GRANT_INVALID');
    expect((await state(request.id))?.state).toBe('approved');
  });

  it('a role below the request floor does not stand', async () => {
    const { request, redeem } = await approvedByAdmin(['read_only']);
    const res = await redeem();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
    expect((await state(request.id))?.state).toBe('approved');
  });
});
