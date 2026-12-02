import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { act, kit } from './act-test-fixtures.ts';
import { beforeRun } from './help-race-test-fixtures.ts';
import {
  body,
  call,
  code,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { RACE_HELP_TRANSITION } from './race-tags.ts';
import { rebindStaff } from './staff-rebind-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

async function asked() {
  const t = await kit.scanTemplate('Epoch', {
    actions: [{ id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' }],
  });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  const answerer = await s.device('scan');
  const boss = await s.bind(answerer, 'manager');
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
  return { s, answerer, boss, request, input };
}
const bump = (staffId: string) => (db: D1Database) =>
  run(db, 'UPDATE scan_staff SET pin_set_at = pin_set_at + 1 WHERE id = ?', [staffId]);
const row = (id: string) =>
  first<{ state: string; decided_auth_epoch: number | null }>(
    kit.env.DB,
    'SELECT state, decided_auth_epoch FROM scan_help_requests WHERE id = ?',
    [id],
  );
const audits = async (id: string) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ? AND action LIKE 'scan.help.%'",
      [id],
    )
  )?.n;

describe('approval and the staff auth epoch', () => {
  it('an epoch bump between the guard and the decision refuses it and writes nothing', async () => {
    const { answerer, boss, request } = await asked();
    const { result, fired } = await beforeRun(kit.env, RACE_HELP_TRANSITION, bump(boss.id), () =>
      resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(await code(result)).toBe('SCAN_STAFF_CHANGED');
    const after = await row(request.id);
    expect(after?.state).toBe('open');
    expect(after?.decided_auth_epoch).toBeNull();
    expect(await audits(request.id)).toBe(0);
  });

  it('a sign-in that moved on its own (scan_staff untouched) refuses the decision, and a fresh sign-in answers it', async () => {
    const { answerer, boss, request } = await asked();
    const { result, fired } = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      (db) =>
        run(db, 'UPDATE scanners SET staff_auth_epoch = staff_auth_epoch + 1 WHERE id = ?', [
          answerer.id,
        ]),
      () => resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(await code(result)).toBe('SCAN_STAFF_CHANGED');
    expect((await row(request.id))?.state).toBe('open');
    expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
      403,
    );
    await rebindStaff(kit.env, kit.clock, answerer.id, boss.id);
    expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
      200,
    );
  });

  it('an approver who signed out in the window gets SCAN_STAFF_CHANGED; a moved request stays HELP_STALE', async () => {
    const { answerer, request } = await asked();
    const out = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      (db) => run(db, 'UPDATE scanners SET staff_id = NULL WHERE id = ?', [answerer.id]),
      () => resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(await code(out.result)).toBe('SCAN_STAFF_CHANGED');
    const other = await asked();
    const moved = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      async () => {
        await call(other.s.first.headers, other.request.id, 'cancel');
      },
      () => resolve(other.answerer.headers, other.request.id, 'approved', other.request.version),
    );
    expect(await code(moved.result)).toBe('HELP_STALE');
  });

  it('a decision recorded just before a bump is refused at redeem', async () => {
    const { s, answerer, boss, request, input } = await asked();
    expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
      200,
    );
    await bump(boss.id)(kit.env.DB);
    const res = await act(s.first.headers, input, {
      actionId: 'tier',
      value: 'Gold',
      approval: { requestId: request.id },
    });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
  });
});
