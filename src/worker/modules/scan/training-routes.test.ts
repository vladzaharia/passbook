import { describe, expect, it, vi } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import {
  TrainingDetailSchema,
  TrainingListSchema,
} from '../../../shared/contracts/scan-training-progress.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { getProgress, saveProgress } from './repo-training.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';
import { emptyProgress } from './training-progress.ts';
import { recordProgress } from './training-service.ts';

vi.mock('./repo-training.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./repo-training.ts')>();
  return { ...real, saveProgress: vi.fn(real.saveProgress) };
});

const kit = setupStaffAdminTestKit();

const q = () => `orgId=${encodeURIComponent(kit.orgId)}`;
const actorFor = (id: string) =>
  ({
    principal: 'scanner',
    orgId: kit.orgId,
    staff: { id, role: 'door' },
    terminal: false,
  }) as unknown as ScanActor;

describe('training API', () => {
  it('lists, signs off, undoes and resets, each audited', async () => {
    const door = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Riley', role: 'door' });
    const mgr = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Sam', role: 'manager' });
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    await recordProgress(ctx, actorFor(door.id), { kind: 'round_complete', round: 'scanner' });
    await recordProgress(ctx, actorFor(door.id), {
      kind: 'run_start',
      round: 'kiosk',
      run: 'round',
    });

    const res = await kit.send('GET', `/training?${q()}`);
    expect(res.status).toBe(200);
    const list = TrainingListSchema.parse(await res.json()).items;
    const riley = list.find((r) => r.staffId === door.id);
    expect(riley?.rounds.map((r) => [r.round, r.state])).toEqual([
      ['scanner', 'practised'],
      ['kiosk', 'in_progress'],
    ]);
    expect(list.find((r) => r.staffId === mgr.id)?.rounds).toHaveLength(3);

    const notPractised = TrainingListSchema.parse(
      await (await kit.send('GET', `/training?${q()}&filter=not_practised`)).json(),
    ).items;
    expect(notPractised.map((r) => r.staffId)).toContain(mgr.id);
    expect(notPractised.map((r) => r.staffId)).not.toContain(door.id);

    const signed = await kit.send('POST', `/${door.id}/training/sign-off?${q()}`, {
      rounds: ['scanner'],
    });
    expect(signed.status).toBe(200);
    const detail = TrainingDetailSchema.parse(await signed.json());
    expect(detail.signOffs).toMatchObject([{ round: 'scanner', signedOffBy: kit.userId }]);
    expect(detail.rounds[0]?.signedOff?.at).toBeTypeOf('number');

    const unsigned = TrainingListSchema.parse(
      await (await kit.send('GET', `/training?${q()}&filter=not_signed_off`)).json(),
    ).items;
    expect(unsigned.map((r) => r.staffId)).not.toContain(door.id);

    const undo = await kit.send('POST', `/${door.id}/training/undo-sign-off?${q()}`, {
      rounds: ['scanner'],
    });
    expect(TrainingDetailSchema.parse(await undo.json()).signOffs).toEqual([]);

    const reset = await kit.send('POST', `/${door.id}/training/reset-practice?${q()}`, {
      rounds: ['scanner', 'kiosk'],
    });
    const after = TrainingDetailSchema.parse(await reset.json());
    expect(after.progress).toEqual([]);
    expect(after.rounds.map((r) => r.state)).toEqual(['not_started']);

    for (const action of [
      'scan_staff.training_signoff',
      'scan_staff.training_signoff_undo',
      'scan_staff.training_reset',
    ])
      expect(
        await first(kit.env.DB, 'SELECT 1 AS x FROM audit_log WHERE action = ? AND target_id = ?', [
          action,
          door.id,
        ]),
      ).not.toBeNull();
  });

  it('refuses another org’s staff and a bad round', async () => {
    const door = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Riley', role: 'door' });
    const other = await kit.send('GET', `/${door.id}/training?orgId=${crypto.randomUUID()}`);
    expect([403, 404]).toContain(other.status);
    const bad = await kit.send('POST', `/${door.id}/training/sign-off?${q()}`, {
      rounds: ['nope'],
    });
    expect(bad.status).toBe(422);
  });

  it('refuses Sam Practice by id with the same not-found code', async () => {
    const sam = await makeScanStaff(kit.f, {
      orgId: kit.orgId,
      name: 'Sam Practice',
      role: 'manager',
    });
    await run(kit.env.DB, 'DELETE FROM scan_staff WHERE id = ?', [sam.id]);
    await run(
      kit.env.DB,
      `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,created_at,updated_at,practice) VALUES (?,?,?,'manager','x',1,1,1,1)`,
      [sam.id, kit.orgId, 'Sam Practice'],
    );
    const res = await kit.send('POST', `/${sam.id}/training/sign-off?${q()}`, {
      rounds: ['scanner'],
    });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe('SCAN_STAFF_NOT_FOUND');
  });

  it('refuses progress from a device with nobody signed in', async () => {
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    await expect(
      recordProgress(
        ctx,
        { principal: 'scanner', staff: null, terminal: false } as unknown as ScanActor,
        {
          kind: 'round_complete',
          round: 'scanner',
        },
      ),
    ).rejects.toMatchObject({ code: 'STAFF_NOT_BOUND' });
  });

  it('keeps kiosk out of the needed rounds in the filter and the row alike', async () => {
    const door = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Kim', role: 'door' });
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    await recordProgress(ctx, actorFor(door.id), { kind: 'round_complete', round: 'scanner' });
    await recordProgress(ctx, actorFor(door.id), {
      kind: 'run_start',
      round: 'kiosk',
      run: 'round',
    });
    const res = await kit.send('GET', `/training?${q()}&filter=not_practised`);
    const items = TrainingListSchema.parse(await res.json()).items;
    expect(items.map((r) => r.staffId)).not.toContain(door.id);
  });

  it('rejects a step from another round', async () => {
    const door = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Lee', role: 'door' });
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    await expect(
      recordProgress(ctx, actorFor(door.id), {
        kind: 'step_done',
        round: 'scanner',
        step: 'desk.find',
      } as never),
    ).rejects.toMatchObject({ code: 'PRACTICE_STEP_NOT_IN_ROUND' });
  });

  it('refuses a stale write and never undoes Practised or a reset', async () => {
    const door = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Max', role: 'door' });
    const db = kit.env.DB;
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    await recordProgress(ctx, actorFor(door.id), {
      kind: 'run_start',
      round: 'scanner',
      run: 'round',
    });
    const read = await getProgress(db, kit.orgId, door.id, 'scanner');
    if (!read) throw new Error('no row');
    // The device read the row, then another write finished the round.
    await recordProgress(ctx, actorFor(door.id), { kind: 'round_complete', round: 'scanner' });
    const stale = { ...read.progress, state: 'in_progress' as const, practisedAt: null };
    expect(await saveProgress(db, kit.orgId, stale, read.version)).toBe(false);
    expect((await getProgress(db, kit.orgId, door.id, 'scanner'))?.progress.state).toBe(
      'practised',
    );

    // A console reset lands between that device's read and write: the write must not bring the row back.
    const again = await getProgress(db, kit.orgId, door.id, 'scanner');
    if (!again) throw new Error('no row');
    await kit.send('POST', `/${door.id}/training/reset-practice?${q()}`, { rounds: ['scanner'] });
    expect(await saveProgress(db, kit.orgId, again.progress, again.version)).toBe(false);
    expect(await getProgress(db, kit.orgId, door.id, 'scanner')).toBeNull();
    // A first write that raced another first write does not overwrite it either.
    const fresh = emptyProgress(door.id, 'desk', 1);
    expect(await saveProgress(db, kit.orgId, fresh, null)).toBe(true);
    expect(await saveProgress(db, kit.orgId, fresh, null)).toBe(false);
    // And another org's id reaches nothing.
    expect(await saveProgress(db, 'other-org', emptyProgress(door.id, 'approval', 1), null)).toBe(
      false,
    );
  });
  it('retries once when the first write loses the version race', async () => {
    const door = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Casey', role: 'door' });
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    vi.mocked(saveProgress).mockClear();
    vi.mocked(saveProgress).mockResolvedValueOnce(false);
    const out = await recordProgress(ctx, actorFor(door.id), {
      kind: 'run_start',
      round: 'scanner',
      run: 'round',
    });
    expect(out.state).toBe('in_progress');
    expect(vi.mocked(saveProgress)).toHaveBeenCalledTimes(2);
    expect((await getProgress(kit.env.DB, kit.orgId, door.id, 'scanner'))?.progress.state).toBe(
      'in_progress',
    );
  });

  it('ends in 409 when both attempts lose the race', async () => {
    const door = await makeScanStaff(kit.f, { orgId: kit.orgId, name: 'Drew', role: 'door' });
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    vi.mocked(saveProgress).mockClear();
    vi.mocked(saveProgress).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    await expect(
      recordProgress(ctx, actorFor(door.id), { kind: 'run_start', round: 'scanner', run: 'round' }),
    ).rejects.toMatchObject({ code: 'TRAINING_PROGRESS_CONFLICT', status: 409 });
    expect(vi.mocked(saveProgress)).toHaveBeenCalledTimes(2);
    expect(await getProgress(kit.env.DB, kit.orgId, door.id, 'scanner')).toBeNull();
  });
});
