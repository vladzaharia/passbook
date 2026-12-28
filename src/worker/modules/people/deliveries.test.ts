import { describe, expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import {
  exportProfile,
  profilePrivacy,
  updateProfilePrivacy,
} from '../data-requests/service-profile.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { recoverProjections, refreshProjection } from './deliveries.ts';
import { commitProjection, projectionStatus, projectionTarget } from './repo-deliveries.ts';
import { updateProfileSample } from './sample.ts';

async function setup(follow = true) {
  const f = await fixture(true, true, {
    use: 'ongoing',
    updates: follow ? 'follow_updates' : 'reauthorize',
  });
  const { ctx, db, pass } = f;
  await f.decide('accept');
  const read = async () => {
    const row = await first<{
      id: string;
      rev: number;
      ack: number;
      applied: number | null;
      closed: number;
      generation: number;
    }>(
      db,
      'SELECT id,desired_revision AS rev,applied_revision AS applied,acknowledged AS ack,closed,generation FROM profile_view_outbox WHERE request_id=?',
      [f.request.id],
    );
    if (!row) throw new Error('No destination');
    return row;
  };
  const job = async () => {
    const { id, generation } = await read();
    return {
      kind: 'profile.refresh' as const,
      orgId: pass.orgId,
      passId: pass.id,
      decisionId: id,
      generation,
    };
  };
  const worker = createJobContext(ctx.env, 'profile.refresh', { clock: ctx.clock });
  let sampleRevision = 0;
  const edit = () =>
    updateProfileSample(ctx, f.owner.principal, f.request.id, {
      expectedUserId: f.owner.owner.id,
      expectedRevision: 2,
      sampleRevision: sampleRevision++,
    });
  async function screen() {
    const device = await f.device();
    const result = ProfilePreflightResultSchema.parse(
      await (await f.preflight(device.headers, { ...f.body, idempotencyKey: key() })).json(),
    );
    if (result.step !== 'wait') throw new Error(`Expected authorized view: ${result.step}`);
    const show = async (receiptId?: string) =>
      StaffProfileViewSchema.parse(
        await (
          await f.kit.post(
            device.headers,
            `/profile-checks/${result.attemptId}/view`,
            receiptId ? { operation: 'refresh', receiptId } : { operation: 'open' },
          )
        ).json(),
      );
    const opened = await show();
    if (opened.step !== 'display') throw new Error(`No initial display: ${opened.step}`);
    return { opened, refresh: () => show(opened.receiptId) };
  }
  return { ...f, worker, read, job, edit, screen };
}

describe('the view outbox', () => {
  it('advances only this Test profile and rejects a stale or foreign change', async () => {
    const f = await setup();
    const changed = await f.edit();
    expect(changed.sample).toMatchObject({ revision: 1, projection: 'pending' });
    const params = { expectedUserId: f.owner.owner.id, expectedRevision: 2, sampleRevision: 0 };
    await expect(
      updateProfileSample(f.ctx, f.owner.principal, f.request.id, params),
    ).rejects.toMatchObject({ code: 'PROFILE_DECISION_CONFLICT' });
    await expect(
      updateProfileSample(f.ctx, f.owner.principal, f.request.id, {
        ...params,
        expectedUserId: f.ctx.ids.id(),
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await f.read()).toMatchObject({ generation: 2, rev: 1 });
    expect(
      await first(
        f.db,
        'SELECT count(*) AS n FROM person_fields f JOIN people p ON p.id=f.person_id WHERE p.user_id=?',
        [f.owner.owner.id],
      ),
    ).toEqual({ n: 0 });
  });
  it('suspends publishing by destination and still clears withdrawals with every switch off', async () => {
    const f = await setup();
    const job = await f.job();
    f.ctx.env.PROFILE_TEST_ORG_IDS = f.ctx.ids.id();
    await refreshProjection(f.worker, job);
    await recoverProjections(f.worker);
    expect(await f.read()).toMatchObject({ ack: 0, applied: null });
    f.ctx.env.PROFILE_TEST_ORG_IDS = job.orgId;
    await recoverProjections(f.worker);
    expect(await f.read()).toMatchObject({ ack: 1, applied: 0 });
    await f.edit();
    f.ctx.env.PROFILE_DELIVERY_ENABLED = '0';
    await refreshProjection(f.worker, await f.job());
    await recoverProjections(f.worker);
    expect(await f.read()).toMatchObject({ ack: 1, applied: null });
    f.ctx.env.PROFILE_PROMPTS_ENABLED = '0';
    f.ctx.env.PROFILE_VIEWS_ENABLED = '0';
    await f.decide('withdraw');
    await recoverProjections(f.worker);
    expect(await f.read()).toMatchObject({ generation: 3, ack: 3, applied: null, closed: 1 });
  });
  it('coalesces edits, protects scope, and cannot restore a withdrawn grant with reordered replies', async () => {
    const f = await setup();
    const initial = await f.job();
    const firstTarget = await projectionTarget(f.worker, initial);
    if (!firstTarget) throw new Error('Missing target');
    await refreshProjection(f.worker, { ...initial, orgId: f.ctx.ids.id() });
    expect(await f.read()).toMatchObject({ ack: 0, applied: null });
    await refreshProjection(f.worker, initial);
    expect(await f.read()).toMatchObject({ ack: 1, applied: 0 });
    await f.edit();
    const older = await f.job();
    const snapshot = await projectionTarget(f.worker, older);
    if (!snapshot) throw new Error('Missing pending edit');
    await f.edit();
    const newest = await f.job();
    expect(await f.read()).toMatchObject({ generation: 3, rev: 2, applied: null });
    await refreshProjection(f.worker, newest);
    await refreshProjection(f.worker, older);
    expect(await f.read()).toMatchObject({ generation: 3, ack: 3, applied: 2 });
    await f.decide('withdraw');
    await commitProjection(f.worker, older, snapshot, true);
    await commitProjection(f.worker, initial, firstTarget, true);
    await recoverProjections(f.worker);
    await refreshProjection(f.worker, newest);
    expect(await f.read()).toMatchObject({ generation: 4, closed: 1, applied: null, ack: 4 });
  });
  it('closes two active views while an older refresh is in flight and ignores it after erasure', async () => {
    const f = await setup();
    const { ctx, owner } = f;
    const [a, b] = await Promise.all([f.screen(), f.screen()]);
    const initial = await f.job();
    await refreshProjection(f.worker, initial);
    await f.edit();
    const pending = await f.job();
    const target = await projectionTarget(f.worker, pending);
    if (!target) throw new Error('Missing in-flight projection.');
    const before = await exportProfile(ctx, owner.principal);
    expect(before.sharing).toMatchObject([{ state: 'approved' }]);
    await f.decide('withdraw');
    for (const screen of [a, b]) expect(await screen.refresh()).toEqual({ step: 'desk' });
    expect(await commitProjection(f.worker, pending, target, true)).toBe(false);
    expect(await f.read()).toMatchObject({ closed: 1, applied: null });
    expect((await exportProfile(ctx, owner.principal)).sharing).toMatchObject([
      { state: 'withdrawn' },
    ]);
    const { etag } = await profilePrivacy(ctx, owner.principal);
    await updateProfilePrivacy(
      ctx,
      owner.principal,
      { expectedUserId: owner.owner.id, status: 'erased' },
      etag,
    );
    await expect(exportProfile(ctx, owner.principal)).rejects.toMatchObject({ status: 403 });
    await refreshProjection(f.worker, initial);
    await refreshProjection(f.worker, pending);
    await recoverProjections(f.worker);
    expect(await projectionTarget(f.worker, pending)).toBeNull();
    for (const screen of [a, b]) expect(await screen.refresh()).toEqual({ step: 'desk' });
  });

  it('updates two active viewers before any task runs, then ends both on recovery', async () => {
    const f = await setup();
    const a = await f.screen();
    const b = await f.screen();
    expect(a.opened.outputs).toEqual([{ output: 'full_name', value: 'Alex Example' }]);
    await f.edit();
    for (const s of [a, b]) {
      expect(await s.refresh()).toMatchObject({
        step: 'display',
        outputs: [{ output: 'full_name', value: 'Alex Sample' }],
      });
    }
    await run(f.db, 'UPDATE test_people SET recovery_epoch=recovery_epoch+1 WHERE user_id=?', [
      f.owner.owner.id,
    ]);
    expect(await f.read()).toMatchObject({ closed: 1, applied: null });
    expect(
      await (await f.preflight(f.scanner.headers, { ...f.body, idempotencyKey: key() })).json(),
    ).toEqual({ step: 'desk' });
  });
  it('retires acknowledged and queued destinations without affecting another policy', async () => {
    const f = await setup();
    const neighbor = await setup();
    const initial = await f.job();
    await refreshProjection(f.worker, initial);
    await refreshProjection(neighbor.worker, await neighbor.job());
    await f.edit();
    const queued = await f.job();
    const target = await projectionTarget(f.worker, queued);
    if (!target) throw new Error('Missing queued destination');
    const request = await first<{
      id: string;
      orgId: string;
      passId: string;
      revision: number;
      state: string;
    }>(
      f.db,
      'SELECT id,org_id AS orgId,pass_id AS passId,revision,state FROM profile_requests WHERE id=?',
      [f.request.id],
    );
    if (!request) throw new Error('Missing request');
    const retire = () =>
      run(
        f.db,
        `UPDATE profile_sharing_policies SET retired_at=?
      WHERE org_id=? AND mode='test' AND retired_at IS NULL AND (policy_id,version) IN
      (SELECT policy_id,policy_version FROM pass_profile_policies WHERE pass_id=?)`,
        [f.ctx.clock.now(), f.pass.orgId, f.pass.id],
      );
    await retire();
    expect(await f.read()).toMatchObject({ generation: 3, closed: 1, applied: null });
    expect(await projectionStatus(f.ctx, request)).toBe('closed');
    expect(await commitProjection(f.worker, queued, target, true)).toBe(false);
    await retire();
    expect(await f.read()).toMatchObject({ generation: 3, closed: 1 });
    await recoverProjections(f.worker);
    expect(await f.read()).toMatchObject({ ack: 3, closed: 1, applied: null });
    expect(await neighbor.read()).toMatchObject({ generation: 1, ack: 1, closed: 0, applied: 0 });
    await run(
      neighbor.db,
      `UPDATE profile_sharing_policies SET retired_at=?
      WHERE org_id=? AND mode='test' AND retired_at IS NULL AND (policy_id,version) IN
      (SELECT policy_id,policy_version FROM pass_profile_policies WHERE pass_id=?)`,
      [neighbor.ctx.clock.now(), neighbor.pass.orgId, neighbor.pass.id],
    );
    expect(await neighbor.read()).toMatchObject({
      generation: 2,
      ack: 1,
      closed: 1,
      applied: null,
    });
  });
  it('reports an acknowledged destination closed when its source account is no longer current', async () => {
    const f = await setup();
    await refreshProjection(f.worker, await f.job());
    const row = await first<{
      id: string;
      orgId: string;
      passId: string;
      revision: number;
      state: string;
    }>(
      f.db,
      'SELECT id,org_id AS orgId,pass_id AS passId,revision,state FROM profile_requests WHERE id=?',
      [f.request.id],
    );
    if (!row) throw new Error('Missing request');
    expect(await projectionStatus(f.ctx, row)).toBe('current');
    await run(f.db, "UPDATE users SET status='disabled' WHERE id=?", [f.owner.owner.id]);
    expect(await projectionStatus(f.ctx, row)).toBe('closed');
  });
  it('pins an approval without updates and expires a pending projection without publishing it', async () => {
    const f = await setup(false);
    await f.edit();
    await recoverProjections(f.worker);
    expect(await f.read()).toMatchObject({ rev: 0, closed: 1, applied: null });
    const other = await setup();
    const j = await other.job();
    other.kit.clock.advance(366 * 86400000);
    await refreshProjection(other.worker, j);
    expect(await other.read()).toMatchObject({ closed: 1, applied: null, ack: 2 });
  });
});
