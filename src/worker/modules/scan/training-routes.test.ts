import { describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';
import { TrainingDetailSchema, TrainingListSchema } from './training-dto.ts';
import { recordProgress } from './training-service.ts';

const kit = setupStaffAdminTestKit();

const q = () => `orgId=${encodeURIComponent(kit.orgId)}`;
const actorFor = (id: string) =>
  ({
    principal: 'scanner',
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
    expect(notPractised.map((r) => r.staffId)).toContain(door.id);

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
    expect(unsigned.map((r) => r.staffId)).toContain(door.id);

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
});
