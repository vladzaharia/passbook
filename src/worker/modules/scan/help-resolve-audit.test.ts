import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { kit } from './act-test-fixtures.ts';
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
import { APPROVALS_PER_HOUR } from './help-resolve.ts';
import { RACE_HELP_TRANSITION } from './race-tags.ts';
import { insertHelp } from './repo-help.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

async function approval() {
  const t = await kit.scanTemplate('Audit', {
    actions: [{ id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' }],
  });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  const answerer = await s.device('scan');
  const approver = await s.bind(answerer, 'manager');
  const ask = async (h: Record<string, string>) => {
    const act = {
      idempotencyKey: key(),
      input: codeOf(pass),
      clientTs: kit.clock.now(),
      actionId: 'tier',
      value: 'Gold',
    };
    const res = await raise(h, { kind: 'approval', topic: 'act', act });
    return (await body<{ request: Req }>(res)).request;
  };
  return { s, answerer, approver, ask, request: await ask(s.first.headers) };
}
const audits = (id: string) =>
  all<{ action: string; detail: string }>(
    kit.env.DB,
    "SELECT action, detail FROM audit_log WHERE target_id = ? AND action LIKE 'scan.help.%'",
    [id],
  );

describe('approval audit', () => {
  it('records the approver, the user and the epoch with the decision', async () => {
    const { answerer, approver, request } = await approval();
    expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
      200,
    );
    const rows = await audits(request.id);
    expect(rows).toHaveLength(1);
    const detail = JSON.parse(rows[0]?.detail ?? '{}');
    expect(detail.staffId).toBe(approver.id);
    expect(detail.userId).toBeNull();
    expect(typeof detail.authEpoch).toBe('number');
  });

  it('writes no audit row when the decision does not land', async () => {
    const { s, answerer, request } = await approval();
    const { result, fired } = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      async () => {
        await call(s.first.headers, request.id, 'cancel');
      },
      () => resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(await audits(request.id)).toHaveLength(0);
  });

  it('two approvers deciding at once: one audit row, naming the winner', async () => {
    const { s, answerer, request } = await approval();
    const other = await s.device('scan');
    const rival = await s.bind(other, 'manager');
    const { result, fired } = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      async () => {
        await resolve(other.headers, request.id, 'approved', request.version);
      },
      () => resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    const rows = await audits(request.id);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.detail ?? '{}').staffId).toBe(rival.id);
  });
});

describe('approval limits', () => {
  it('refuses at resolve when the session turned remote approval off after the raise', async () => {
    const { s, answerer, request } = await approval();
    await run(kit.env.DB, 'UPDATE scanning_sessions SET remote_approvals = 0 WHERE id = ?', [
      s.sessionId,
    ]);
    const res = await resolve(answerer.headers, request.id, 'approved', request.version);
    expect(await code(res)).toBe('HELP_FORBIDDEN');
  });

  it('two approvals racing at 59: one lands, the other hits the cap', async () => {
    const { s, answerer, approver, ask, request } = await approval();
    const other = await s.device('scan');
    await s.bind(other, 'door');
    const second = await ask(other.headers);
    const now = kit.clock.now();
    for (let i = 0; i < APPROVALS_PER_HOUR - 1; i++) {
      const id = kit.fx.ids.id();
      await insertHelp(kit.env.DB, {
        id,
        orgId: kit.org.id,
        mode: 'live',
        sessionId: s.sessionId,
        zoneId: null,
        requesterScannerId: other.id,
        requesterStaffId: null,
        requesterRole: null,
        kind: 'help',
        topic: 'scanner_help',
        needs: 'desk',
        requestHash: null,
        passId: null,
        templateId: null,
        scanId: null,
        reasonCode: null,
        actionId: null,
        actionKind: null,
        amount: null,
        max: null,
        raisedAt: now - 1000,
        expiresAt: now + 60_000,
        idempotencyKey: key(),
      });
      await run(
        kit.env.DB,
        `UPDATE scan_help_requests SET state='approved', resolved_by='responder', decided_by_staff_id=?, decided_at=? WHERE id=?`,
        [approver.id, now - 500, id],
      );
    }
    let rival: Response | undefined;
    const { result, fired } = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      async () => {
        rival = await resolve(answerer.headers, second.id, 'approved', second.version);
      },
      () => resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(fired).toBe(true);
    expect(rival?.status).toBe(200);
    expect(await code(result)).toBe('HELP_APPROVER_LIMIT');
    const row = await first<{ state: string }>(
      kit.env.DB,
      'SELECT state FROM scan_help_requests WHERE id = ?',
      [request.id],
    );
    expect(row?.state).toBe('open');
  });
});
