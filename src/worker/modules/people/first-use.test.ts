import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { handleProfileFirstUse, recoverProfileFirstUse } from './jobs.ts';

async function setup() {
  const f = await fixture(false, false, {
    purpose: 'visit_receipt',
    channel: 'email_delivery',
    outputs: ['email'],
    assurance: 'endpoint',
    allowedAskAt: ['first_scan'],
    allowedRequired: [false],
  });
  const { kit, scanner, body, pass, db, request } = f;
  const job = createJobContext(kit.env, 'profile.first_use', { clock: kit.clock });
  const deliver = () =>
    handleProfileFirstUse({ kind: 'profile.first_use', orgId: pass.orgId, passId: pass.id }, job);
  const scan = async (headers = scanner.headers) => {
    const r = await kit.post(headers, '/actions', {
      ...body,
      idempotencyKey: key(),
      clientTs: kit.clock.now(),
    });
    expect(r.status).toBe(200);
    return r.json<{ scanId: string; kind: string }>();
  };
  const offer = () =>
    first(db, 'SELECT scan_id,decision_id FROM profile_first_uses WHERE request_id=?', [
      request.id,
    ]);
  const receipt = () =>
    first(db, 'SELECT scan_id,status FROM profile_deliveries WHERE request_id=?', [request.id]);
  return { ...f, deliver, scan, offer, receipt, job };
}

describe('an optional first-use receipt', () => {
  it('opens one offer at the winning action and records one synthetic delivery after approval', async () => {
    const f = await setup();
    expect(await f.offer()).toBeNull();
    const visit = await f.scan();
    expect(visit.kind).toBe('ok');
    expect(await f.offer()).toEqual({ scan_id: visit.scanId, decision_id: null });
    expect(
      await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
    ).toEqual({ state: 'pending' });
    await f.deliver();
    expect(await f.receipt()).toBeNull();
    await f.decide('accept');
    await Promise.all([f.deliver(), f.deliver()]);
    await recoverProfileFirstUse(f.job);
    expect(await f.receipt()).toEqual({ scan_id: visit.scanId, status: 'captured' });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM profile_deliveries WHERE request_id=?', [
        f.request.id,
      ]),
    ).toEqual({ n: 1 });
  });
  it('binds an advance approval to only the winning first action', async () => {
    const f = await setup();
    await f.decide('accept');
    await f.deliver();
    expect(await f.receipt()).toBeNull();
    const other = await f.device();
    const visits = await Promise.all([f.scan(), f.scan(other.headers)]);
    const won = visits.filter((v) => v.kind === 'ok');
    expect(won).toHaveLength(1);
    expect(await f.offer()).toMatchObject({
      scan_id: won[0]?.scanId,
      decision_id: expect.any(String),
    });
    await f.deliver();
    expect(await f.receipt()).toEqual({ scan_id: won[0]?.scanId, status: 'captured' });
  });
  it('stops after endpoint change, withdrawal or reversal', async () => {
    const changed = await setup();
    await changed.decide('accept');
    await changed.scan();
    await run(changed.db, 'UPDATE test_people SET recovery_epoch=recovery_epoch+1 WHERE org_id=?', [
      changed.pass.orgId,
    ]);
    await changed.deliver();
    expect(await changed.receipt()).toBeNull();
    const withdrawn = await setup();
    await withdrawn.decide('accept');
    await withdrawn.scan();
    await withdrawn.decide('withdraw');
    await withdrawn.deliver();
    expect(await withdrawn.receipt()).toBeNull();
    const reversed = await setup();
    await reversed.decide('accept');
    const scan = await reversed.scan();
    await run(reversed.db, 'UPDATE scans SET undone_by=?,undone_at=? WHERE id=?', [
      reversed.ctx.ids.id(),
      reversed.ctx.clock.now(),
      scan.scanId,
    ]);
    await reversed.deliver();
    expect(await reversed.receipt()).toBeNull();
  });
});
