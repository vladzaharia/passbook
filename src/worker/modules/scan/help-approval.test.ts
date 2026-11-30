import { beforeAll, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { kit } from './act-test-fixtures.ts';
import {
  body,
  claim,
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

async function approvalCase(requesterRole: 'door' | 'desk' | 'manager' = 'door') {
  const t = await kit.scanTemplate('Approval desk', { actions: [SET] });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: requesterRole, templateIds: [t] });
  const act = {
    idempotencyKey: key(),
    input: codeOf(pass),
    clientTs: kit.clock.now(),
    actionId: 'tier',
    value: 'Gold',
  };
  const answerer = await s.device('scan');
  const boss = await s.bind(answerer, 'manager');
  return { s, act, answerer, pass, boss };
}

describe('approval requests', () => {
  it('raises for a locked act, then a manager approves with a grant and an audit row', async () => {
    const { s, act, answerer } = await approvalCase();
    const res = await raise(s.first.headers, { kind: 'approval', topic: 'act', act });
    expect(res.status, await res.clone().text()).toBe(200);
    const { request } = await body<{ request: Req & { needs: string } }>(res);
    expect(request.needs).toBe('manager');
    const done = await body<Req & { grantExpiresAt: number }>(
      await resolve(answerer.headers, request.id, 'approved', request.version),
    );
    expect(done.state).toBe('approved');
    expect(done.grantExpiresAt).toBeGreaterThan(kit.clock.now());
    const audit = await all<{ action: string; detail: string }>(
      kit.env.DB,
      "SELECT action, detail FROM audit_log WHERE target_id = ? AND action = 'scan.help.approved'",
      [request.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.detail).not.toMatch(/Anna|Popescu/);
  });

  it('a deny records the reason and is audited', async () => {
    const { s, act, answerer } = await approvalCase();
    const { request } = await body<{ request: Req }>(
      await raise(s.first.headers, { kind: 'approval', topic: 'act', act }),
    );
    const done = await body<Req & { denyReason: string }>(
      await resolve(answerer.headers, request.id, 'denied', request.version, {
        denyReason: 'see_desk',
      }),
    );
    expect(done).toMatchObject({ state: 'denied', denyReason: 'see_desk' });
    const n = await all(
      kit.env.DB,
      "SELECT id FROM audit_log WHERE target_id = ? AND action = 'scan.help.denied'",
      [request.id],
    );
    expect(n).toHaveLength(1);
  });

  it('a desk cannot approve a manager request', async () => {
    const { s, act } = await approvalCase();
    const { request } = await body<{ request: Req }>(
      await raise(s.first.headers, { kind: 'approval', topic: 'act', act }),
    );
    const d = await s.device('scan');
    await s.bind(d, 'desk');
    expect(await code(await claim(d.headers, request.id, request.version))).toBe('HELP_ROLE');
  });

  it('refuses an approval that needs none', async () => {
    const t = await kit.scanTemplate('Free', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    const pass = await kit.scanPass(t);
    const s = await makeHelpSession({ staffRole: 'manager', templateIds: [t] });
    const act = {
      idempotencyKey: key(),
      input: codeOf(pass),
      clientTs: kit.clock.now(),
      actionId: 'check_in',
    };
    expect(await code(await raise(s.first.headers, { kind: 'approval', topic: 'act', act }))).toBe(
      'HELP_NOT_NEEDED',
    );
  });

  it('stops an approver after 60 an hour', async () => {
    const { s, act, answerer, boss } = await approvalCase();
    for (let i = 0; i < 60; i++)
      await kit.env.DB.prepare(
        `INSERT INTO scan_help_requests (id, org_id, mode, session_id, requester_scanner_id, kind, topic, needs, state,
           raised_at, expires_at, decided_by_scanner_id, decided_by_staff_id, resolved_by, decided_at, idempotency_key, version)
         VALUES (?, ?, 'live', ?, ?, 'approval', 'act', 'manager', 'approved', ?, ?, ?, ?, 'responder', ?, ?, 1)`,
      )
        .bind(
          kit.fx.ids.id(),
          kit.org.id,
          s.sessionId,
          s.first.id,
          kit.clock.now() - 30 * 60_000,
          kit.clock.now() + 60_000,
          answerer.id,
          boss.id,
          kit.clock.now() - 500,
          key(),
        )
        .run();
    const { request } = await body<{ request: Req }>(
      await raise(s.first.headers, { kind: 'approval', topic: 'act', act }),
    );
    expect(
      await code(await resolve(answerer.headers, request.id, 'approved', request.version)),
    ).toBe('HELP_APPROVER_LIMIT');
    // A deny still goes through.
    expect((await resolve(answerer.headers, request.id, 'denied', request.version)).status).toBe(
      200,
    );
  });
});
