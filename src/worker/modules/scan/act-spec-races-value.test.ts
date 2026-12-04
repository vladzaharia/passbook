import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { specStats } from './act-spec-reads.ts';
import { kit, reviseReplayTemplate, setupActionFixture } from './act-test-fixtures.ts';
import { afterBatch } from './batch-interceptor-test-support.ts';
import { RACE_SCAN_CLAIM } from './race-tags.ts';
import { codeOf, key } from './test-kit.ts';

/* A connection disabled after the claim batch refuses a value hit at its commit, as a check-in's. */
const ADD = {
  id: 'add',
  label: 'Add',
  kind: 'add',
  input: 'balance',
  repeat: 'always',
  amount: 1,
} as const;

let plain: string;
let termed: string;
beforeAll(async () => {
  await setupActionFixture();
  plain = await kit.scanTemplate('Spec value', { actions: [ADD] });
  termed = await kit.scanTemplate('Spec term', { actions: [ADD] });
  await reviseReplayTemplate(termed, (m) => {
    m.behaviors = [
      {
        use: 'term',
        version: 1,
        config: { start: 'startsAt', startOn: 'first-scan', unit: 'months', length: 12 },
      },
    ];
  });
});

async function disabledAfterClaim(template: string) {
  const s = await kit.scanner({ templateIds: [template], settings: { roleWithoutSignIn: 'desk' } });
  const p = await kit.scanPass(template, { balance: 5 });
  const connectionId = kit.ctx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO connections (id, org_id, connector_type, name, created_at, updated_at)
     VALUES (?, ?, 'demo', 'Spec race', 1, 1)`,
    [connectionId, kit.org.id],
  );
  await run(kit.env.DB, "UPDATE passes SET connection_id=?, external_ref='spec-race' WHERE id=?", [
    connectionId,
    p.id,
  ]);
  const before = { ...specStats };
  const { result, fired } = await afterBatch(
    kit.env,
    RACE_SCAN_CLAIM,
    async (db) =>
      void (await run(db, 'UPDATE connections SET enabled=0 WHERE id=?', [connectionId])),
    () =>
      kit.post(s.headers, '/actions', {
        input: codeOf(p),
        clientTs: kit.clock.now(),
        idempotencyKey: key(),
        actionId: 'add',
      }),
  );
  expect(fired).toBe(true);
  expect(specStats.hit - before.hit).toBe(1);
  expect(specStats.miss - before.miss).toBe(0);
  const body = (await result.json()) as { code?: string };
  const row = await first<{ personalization: string }>(
    kit.env.DB,
    'SELECT personalization FROM passes WHERE id=?',
    [p.id],
  );
  const oks = await all<{ id: string }>(
    kit.env.DB,
    "SELECT id FROM scans WHERE pass_id=? AND outcome='ok'",
    [p.id],
  );
  return { status: result.status, code: body.code, row, oks };
}

describe('a connection disabled after the claim batch', () => {
  it('refuses a value action at commit: 409 PASS_CONFLICT, nothing committed', async () => {
    const r = await disabledAfterClaim(plain);
    expect([r.status, r.code]).toEqual([409, 'PASS_CONFLICT']);
    expect(JSON.parse(r.row?.personalization ?? '{}')).toMatchObject({ balance: 5 });
    expect(r.oks).toEqual([]);
  });

  it('refuses a term-stamp action at commit: 409 PASS_CONFLICT, nothing committed', async () => {
    const r = await disabledAfterClaim(termed);
    expect([r.status, r.code]).toEqual([409, 'PASS_CONFLICT']);
    expect(JSON.parse(r.row?.personalization ?? '{}')).toMatchObject({ balance: 5 });
    expect(r.oks).toEqual([]);
  });
});
