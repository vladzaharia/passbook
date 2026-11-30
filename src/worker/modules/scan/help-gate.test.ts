import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { kit as actKit } from './act-test-fixtures.ts';
import {
  claim,
  code,
  kit,
  makeHelpSession,
  raise,
  raised,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const setApprovals = (orgId: string, value: string) =>
  run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at)
     VALUES (?, 'scanning.approvals', ?, 1)`,
    [orgId, value],
  );

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;

async function approvalBody(mode?: 'test') {
  const t = await actKit.scanTemplate('Gate desk', { actions: [SET] });
  const pass = await actKit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({
    staffRole: 'door',
    templateIds: [t],
    ...(mode ? { mode } : {}),
  });
  const act = {
    idempotencyKey: key(),
    input: codeOf(pass),
    clientTs: kit.clock.now(),
    actionId: 'tier',
    value: 'Gold',
  };
  return { s, approval: { kind: 'approval', topic: 'act', act } };
}

describe('approvals reach gate', () => {
  it('Live stops raising, claiming and resolving approvals once the plan drops scanning.approvals', async () => {
    const { s, approval } = await approvalBody();
    const answerer = await s.device('scan');
    await s.bind(answerer, 'manager');
    const r = await raised(s.first.headers, approval);
    await setApprovals(kit.org.id, '0');
    try {
      expect(await code(await raise(s.first.headers, approval))).toBe('FEATURE_NOT_INCLUDED');
      expect(await code(await claim(answerer.headers, r.id, r.version))).toBe(
        'FEATURE_NOT_INCLUDED',
      );
      expect(await code(await resolve(answerer.headers, r.id, 'denied', r.version))).toBe(
        'FEATURE_NOT_INCLUDED',
      );
    } finally {
      await setApprovals(kit.org.id, '1');
    }
  });

  it('Test mode is not gated', async () => {
    const { s, approval } = await approvalBody('test');
    await setApprovals(kit.org.id, '0');
    try {
      const res = await raise(s.first.headers, approval);
      expect(await code(res)).not.toBe('FEATURE_NOT_INCLUDED');
    } finally {
      await setApprovals(kit.org.id, '1');
    }
  });
});
