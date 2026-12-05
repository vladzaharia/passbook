import { beforeEach, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { getConnection } from './repo.ts';
import { prepare } from './runtime.ts';
import * as service from './service.ts';
import { applyChanges, type Change } from './sync-apply.ts';
import { applyVoidHold } from './sync-void-guard.ts';
import { createDemo, type Kit, linkedPass, makeKit } from './test-kit.ts';
import { resolveHeldVoids } from './void-hold.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
});

async function setup(live: number) {
  const dto = await createDemo(kit, { onMissing: 'void' });
  for (let i = 0; i < live; i++) await linkedPass(kit, dto.id, `r-${i}`);
  return dto;
}

async function apply(
  connectionId: string,
  deleted: number,
  flag: 'deleted' | 'missing' = 'deleted',
) {
  const conn = await getConnection(kit.env.DB, connectionId);
  if (!conn) throw new Error('Missing connection');
  const prep = await prepare(kit.sctx, conn);
  const changes: Change[] = Array.from({ length: deleted }, (_, i) => ({
    ref: `r-${i}`,
    [flag]: true,
  }));
  return applyChanges(
    kit.sctx,
    conn,
    prep,
    changes,
    { kind: 'approved', ...kit.seams.release },
    undefined,
    kit.credentialKeysetCommitment,
  );
}

const holdRow = (id: string) =>
  first<{ planned: number; live: number; confirmed_until: number | null }>(
    kit.env.DB,
    'SELECT planned, live, confirmed_until FROM connection_void_holds WHERE connection_id = ?',
    [id],
  );

describe('void blast radius', () => {
  it('holds a run that would void more than 50 passes and 20 percent, and voids nothing', async () => {
    const dto = await setup(60);
    const result = await apply(dto.id, 60);
    expect(result.failure?.code).toBe('CONNECTION_VOID_HOLD');
    expect(result.totals.missing).toBe(0);
    expect(kit.seams.missing).toEqual([]);
    expect(await holdRow(dto.id)).toMatchObject({ planned: 60, live: 60, confirmed_until: null });
    const audit = await all<{ action: string }>(
      kit.env.DB,
      "SELECT action FROM audit_log WHERE target_id = ? AND action = 'connection.void_hold'",
      [dto.id],
    );
    expect(audit).toHaveLength(1);
  });

  it('counts missing changes as pending voids', async () => {
    const dto = await setup(60);
    const result = await apply(dto.id, 60, 'missing');
    expect(result.failure?.code).toBe('CONNECTION_VOID_HOLD');
    expect(kit.seams.missing).toEqual([]);
    expect(await holdRow(dto.id)).toMatchObject({ planned: 60, live: 60 });
  });

  it('applies a run below the thresholds as before', async () => {
    const dto = await setup(60);
    const result = await apply(dto.id, 10);
    expect(result.failure).toBeNull();
    expect(kit.seams.missing).toHaveLength(10);
    expect(await holdRow(dto.id)).toBeNull();
  });

  it('does not guard a connection that only flags missing records', async () => {
    const dto = await createDemo(kit, { onMissing: 'flag' });
    for (let i = 0; i < 60; i++) await linkedPass(kit, dto.id, `r-${i}`);
    const result = await apply(dto.id, 60);
    expect(result.failure).toBeNull();
    expect(await holdRow(dto.id)).toBeNull();
  });

  it('lets the run through once an admin confirms, and refuses a second confirm', async () => {
    const dto = await setup(60);
    await apply(dto.id, 60);
    await resolveHeldVoids(kit.sctx, kit.actor, dto.id, 'confirm');
    const result = await apply(dto.id, 60);
    expect(result.failure).toBeNull();
    expect(kit.seams.missing).toHaveLength(60);
    await expect(resolveHeldVoids(kit.sctx, kit.actor, dto.id, 'confirm')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('discard clears the hold; the next run is checked again', async () => {
    const dto = await setup(60);
    await apply(dto.id, 60);
    await resolveHeldVoids(kit.sctx, kit.actor, dto.id, 'discard');
    expect(await holdRow(dto.id)).toBeNull();
    expect((await apply(dto.id, 60)).failure?.code).toBe('CONNECTION_VOID_HOLD');
  });

  it('discard leaves the cursor of a connector without a skipRemovals hook', async () => {
    const dto = await setup(60);
    await apply(dto.id, 60);
    await run(kit.env.DB, 'UPDATE connections SET cursor = ? WHERE id = ?', [
      'c1:gone::abc',
      dto.id,
    ]);
    await resolveHeldVoids(kit.sctx, kit.actor, dto.id, 'discard');
    expect((await getConnection(kit.env.DB, dto.id))?.cursor).toBe('c1:gone::abc');
  });

  it('does not count deleted refs that have no live pass', async () => {
    const dto = await setup(30);
    const conn = await getConnection(kit.env.DB, dto.id);
    if (!conn) throw new Error('Missing connection');
    const prep = await prepare(kit.sctx, conn);
    const changes: Change[] = Array.from({ length: 60 }, (_, i) => ({
      ref: `ghost-${i}`,
      deleted: true,
    }));
    const result = await applyChanges(
      kit.sctx,
      conn,
      prep,
      changes,
      { kind: 'approved', ...kit.seams.release },
      undefined,
      kit.credentialKeysetCommitment,
    );
    expect(result.failure).toBeNull();
    expect(await holdRow(dto.id)).toBeNull();
  });

  it('counts voids already made in the last hour, read from the passes', async () => {
    const dto = await setup(60);
    for (let i = 0; i < 45; i++) {
      await run(
        kit.env.DB,
        `UPDATE passes SET status = 'voided', sync_error_code = 'RECORD_MISSING', modified_at = ?
         WHERE connection_id = ? AND external_ref = ?`,
        [kit.sctx.clock.now(), dto.id, `r-${i}`],
      );
    }
    const conn = await getConnection(kit.env.DB, dto.id);
    if (!conn) throw new Error('Missing connection');
    const refs = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, i) => ({ ref: `r-${from + i}`, deleted: true }));
    expect(await applyVoidHold(kit.sctx, conn, refs(45, 49))).toBeNull();
    const held = await applyVoidHold(kit.sctx, conn, refs(45, 60));
    expect(held?.code).toBe('CONNECTION_VOID_HOLD');
  });

  it('reads the policy the connection acts on: a void policy that cannot fire holds nothing', async () => {
    const dto = await setup(60);
    const conn = await getConnection(kit.env.DB, dto.id);
    if (!conn) throw new Error('Missing connection');
    const feed = {
      ...conn,
      connectorType: 'http-json',
      mode: 'poll' as const,
      config: { list: { listing: 'feed', path: '/m' } },
      voidWhen: [{ from: '/x', op: 'present' as const }],
    };
    expect(await applyVoidHold(kit.sctx, feed, [], 60)).toBeNull();
    expect(await applyVoidHold(kit.sctx, conn, [], 60)).toMatchObject({
      code: 'CONNECTION_VOID_HOLD',
    });
  });
});

describe('void hold in the admin read API', () => {
  it('shows the count and live total until the hold is resolved', async () => {
    const dto = await setup(60);
    await apply(dto.id, 60);
    const held = { planned: 60, live: 60, heldAt: kit.clock.now() };
    expect((await service.getDetail(kit.sctx, dto.id)).voidHold).toEqual(held);
    const row = (await service.listAll(kit.sctx, { orgId: kit.org.id, limit: 10 })).items[0];
    expect(row?.voidHold).toEqual(held);
    await resolveHeldVoids(kit.sctx, kit.actor, dto.id, 'discard');
    expect((await service.getDetail(kit.sctx, dto.id)).voidHold).toBeNull();
  });
});
