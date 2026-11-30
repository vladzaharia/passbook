import { beforeAll, describe, expect, it } from 'vitest';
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
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;

/** A door device asks, a manager's device approves; the grant is ready to spend. */
async function approved() {
  const t = await kit.scanTemplate('Redeem', { actions: [SET] });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  const answerer = await s.device('scan');
  const boss = await s.bind(answerer, 'manager');
  const input = codeOf(pass);
  const raised = { actionId: 'tier', value: 'Gold', input, clientTs: kit.clock.now() };
  const { request } = await body<{ request: Req }>(
    await raise(s.first.headers, {
      kind: 'approval',
      topic: 'act',
      act: { idempotencyKey: key(), ...raised },
    }),
  );
  const res = await resolve(answerer.headers, request.id, 'approved', request.version);
  expect(res.status).toBe(200);
  const redeem = (over: Record<string, unknown> = {}, headers = s.first.headers) =>
    act(headers, input, {
      actionId: 'tier',
      value: 'Gold',
      approval: { requestId: request.id },
      ...over,
    });
  return { s, answerer, boss, request, redeem, pass };
}
const helpRow = (id: string) =>
  first<{ state: string; used_scan_id: string | null }>(
    kit.env.DB,
    'SELECT state, used_scan_id FROM scan_help_requests WHERE id = ?',
    [id],
  );

describe('redeeming an approved request', () => {
  it('spends the grant in the scan: approver and request id on the scan row', async () => {
    const { boss, request, redeem } = await approved();
    const res = await redeem();
    expect(res.status, await res.clone().text()).toBe(200);
    const outcome = await out(res);
    expect(outcome.kind).toBe('ok');
    const scan = await first<{ approved_by: string; help_request_id: string }>(
      kit.env.DB,
      'SELECT approved_by, help_request_id FROM scans WHERE id = ?',
      [outcome.scanId],
    );
    expect(scan).toEqual({ approved_by: boss.id, help_request_id: request.id });
    expect(await helpRow(request.id)).toEqual({ state: 'used', used_scan_id: outcome.scanId });
  });

  it('is single use: a second redemption is refused', async () => {
    const { request, redeem } = await approved();
    expect((await redeem()).status).toBe(200);
    const again = await redeem({ idempotencyKey: key() });
    expect(again.status).toBe(409);
    expect(await code(again)).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(request.id))?.state).toBe('used');
  });

  it('only the requesting device can spend it', async () => {
    const { s, request, redeem } = await approved();
    const other = await s.device('scan');
    await s.bind(other, 'door');
    const res = await redeem({}, other.headers);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(request.id))?.state).toBe('approved');
  });

  it('only for the request that was asked', async () => {
    const { request, redeem } = await approved();
    const res = await redeem({ value: 'Platinum' });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(request.id))?.state).toBe('approved');
  });

  it('lapses after its minute', async () => {
    const { redeem } = await approved();
    kit.clock.set(kit.clock.now() + 61_000);
    const res = await redeem();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
  });

  it('race: two redeems at once spend it exactly once', async () => {
    const { request, redeem } = await approved();
    const both = await Promise.all([redeem(), redeem({ idempotencyKey: key() })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const scans = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scans WHERE help_request_id = ?',
      [request.id],
    );
    expect(scans?.n).toBe(1);
    expect((await helpRow(request.id))?.state).toBe('used');
  });

  it('race: expiry first refuses; a redeem in time spends it and a later expiry sweep leaves it used', async () => {
    const { request, redeem } = await approved();
    expect((await redeem()).status).toBe(200);
    await run(
      kit.env.DB,
      "UPDATE scan_help_requests SET grant_expires_at = ? WHERE id = ? AND state = 'approved'",
      [kit.clock.now() - 1, request.id],
    );
    expect((await helpRow(request.id))?.state).toBe('used');
    const late = await approved();
    await run(kit.env.DB, 'UPDATE scan_help_requests SET grant_expires_at = ? WHERE id = ?', [
      kit.clock.now() - 1,
      late.request.id,
    ]);
    const res = await late.redeem();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(late.request.id))?.state).toBe('approved');
  });

  it('the approver signing out does not void it', async () => {
    const { answerer, redeem } = await approved();
    await run(kit.env.DB, 'UPDATE scanners SET staff_id = NULL WHERE id = ?', [answerer.id]);
    expect((await redeem()).status).toBe(200);
  });

  it('a demotion after the approval voids it (the epoch moved)', async () => {
    const { boss, request, redeem } = await approved();
    await run(
      kit.env.DB,
      "UPDATE scan_staff SET role = 'door', auth_epoch = auth_epoch + 1 WHERE id = ?",
      [boss.id],
    );
    const res = await redeem();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(request.id))?.state).toBe('approved');
  });

  it('a role below the floor voids it even if the epoch did not move', async () => {
    const { boss, redeem } = await approved();
    await run(kit.env.DB, "UPDATE scan_staff SET role = 'desk' WHERE id = ?", [boss.id]);
    const res = await redeem();
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
  });

  it('a demotion between the pre-check and the commit is refused by the SQL role floor alone', async () => {
    const { boss, request, redeem } = await approved();
    const { result, fired } = await beforeBatch(
      kit.env,
      "SET state = 'used'",
      (db) => run(db, "UPDATE scan_staff SET role = 'door' WHERE id = ?", [boss.id]),
      () => redeem(),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(await code(result)).toBe('APPROVAL_GRANT_INVALID');
    expect((await helpRow(request.id))?.state).toBe('approved');
  });

  it('a disabled approver voids it', async () => {
    const { boss, redeem } = await approved();
    await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      kit.clock.now(),
      boss.id,
    ]);
    expect((await redeem()).status).toBe(409);
  });

  it('a revoked approver device voids it', async () => {
    const { answerer, redeem } = await approved();
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      answerer.id,
    ]);
    expect((await redeem()).status).toBe(409);
  });

  it('an unknown request id is refused', async () => {
    const { redeem } = await approved();
    const res = await redeem({ approval: { requestId: 'missing' } });
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('APPROVAL_GRANT_INVALID');
  });
});
