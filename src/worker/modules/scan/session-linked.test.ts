import { describe, expect, it } from 'vitest';
import { makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import { ScanSessionSchema } from '../../../shared/contracts/scan-session.ts';
import { run } from '../../platform/db.ts';
import {
  activityFixture,
  attach,
  workspace,
} from './repo-session-activity-authority-test-fixtures.ts';

async function sessionOf(f: Awaited<ReturnType<typeof activityFixture>>) {
  const res = await f.request('/scan/session', f.scanner.headers);
  expect(res.status).toBe(200);
  return ScanSessionSchema.parse(await res.json());
}

const asOperator = (f: Awaited<ReturnType<typeof activityFixture>>) =>
  run(
    f.kit.env.DB,
    "UPDATE scanning_devices SET surface='operator', effective_surface='operator' WHERE scanner_id=?",
    [f.scanner.id],
  );

async function insertScan(
  f: Awaited<ReturnType<typeof activityFixture>>,
  scannerId: string,
  id: string,
  at: number,
  outcome: string,
) {
  await run(
    f.kit.env.DB,
    `INSERT INTO scans (id,org_id,mode,scanner_id,actor_type,actor_id,actor_key,idempotency_key,request_hash,method,state,outcome,at)
    SELECT ?,org_id,mode,id,'scanner',id,'k'||?,?,'h','manual','done',?,? FROM scanners WHERE id=?`,
    [id, id, id, outcome, at, scannerId],
  );
}

describe('session linked Scanners', () => {
  it('lists the Scanner screens of an Operator session', async () => {
    const f = await activityFixture({ role: 'desk' });
    const mate = await f.kit.scanner();
    await attach(f.kit, mate, f.sessionId);
    await asOperator(f);
    expect((await sessionOf(f)).linked).toEqual([
      { id: mate.id, name: expect.any(String), role: 'scanner', online: expect.any(Boolean) },
    ]);
  });

  it('carries each Scanner newest scan, and none for a Scanner that has not scanned', async () => {
    const f = await activityFixture({ role: 'desk' });
    const mate = await f.kit.scanner();
    const quiet = await f.kit.scanner();
    await attach(f.kit, mate, f.sessionId);
    await attach(f.kit, quiet, f.sessionId);
    await asOperator(f);
    for (const [id, at, outcome] of [
      ['s1', 100, 'ok'],
      ['s2', 200, 'refused'],
    ] as const)
      await insertScan(f, mate.id, id, at, outcome);
    const linked = (await sessionOf(f)).linked ?? [];
    expect(linked.find((d) => d.id === mate.id)?.lastScan).toEqual({
      verdict: 'refused',
      reason: null,
      at: 200,
    });
    expect(linked.find((d) => d.id === quiet.id)?.lastScan).toBeUndefined();
  });

  it('never lists a Scanner of another org or another session', async () => {
    const f = await activityFixture({ role: 'desk' });
    const mate = await f.kit.scanner();
    await attach(f.kit, mate, f.sessionId);
    const apart = await f.kit.scanner();
    await workspace(f.kit, apart, { eventId: 'none' });
    const foreign = await makeScanner(f.kit.fx, { orgId: (await makeOrg(f.kit.fx)).id });
    await workspace(f.kit, foreign, { eventId: 'none' });
    await asOperator(f);
    const ids = ((await sessionOf(f)).linked ?? []).map((d) => d.id);
    expect(ids).toEqual([mate.id]);
  });

  it('is absent without a link', async () => {
    const f = await activityFixture({ role: 'desk' });
    await asOperator(f);
    expect((await sessionOf(f)).linked).toBeUndefined();
  });

  it('is absent on a Scanner, even with a mate in the session', async () => {
    const f = await activityFixture({ role: 'desk' });
    const mate = await f.kit.scanner();
    await attach(f.kit, mate, f.sessionId);
    expect((await sessionOf(f)).linked).toBeUndefined();
  });
});
