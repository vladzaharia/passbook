import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { accessTemplate } from './access-test-fixtures.ts';
import { act, CHECK_IN, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { scanAt, trackedZone } from './occupancy-scan-test-fixtures.ts';
import { bodyOf, doorAndMonitor, overrideAs } from './overrides-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

async function bundleOf(passIds: string[]) {
  const id = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO bundles (id, org_id, mode, name, token, created_at) VALUES (?, ?, 'live', 'Family', ?, ?)`,
    [id, kit.org.id, `h1:${kit.fx.ids.token()}`, kit.clock.now()],
  );
  for (const [i, p] of passIds.entries())
    await run(
      kit.env.DB,
      'INSERT INTO bundle_passes (bundle_id, pass_id, position) VALUES (?, ?, ?)',
      [id, p, i],
    );
}

describe('lookup off: only a pass the client names is refused', () => {
  it('checks in a whole bundle from a scanned code, and refuses a picked pass with group', async () => {
    const t = await kit.scanTemplate('Bundle lookup off', { actions: [CHECK_IN] });
    const door = await kit.scanner({
      templateIds: [t],
      settings: { roleWithoutSignIn: 'desk', lookup: false },
    });
    const a = await kit.scanPass(t);
    const b = await kit.scanPass(t);
    await bundleOf([a.id, b.id]);
    const all = await act(door.headers, codeOf(a), { group: 'bundle', idempotencyKey: key() });
    expect(all.status).toBe(200);
    expect((await out(all)).kind).toBe('ok');
    const picked = await act(
      door.headers,
      { passId: b.id, method: 'manual' },
      { group: 'bundle', idempotencyKey: key() },
    );
    expect(picked.status).toBe(403);
  });

  it('lets a held person in by desk override, and refuses a picked pass', async () => {
    const t = await accessTemplate();
    const gym = await trackedZone({ occupancy: 'enforce' });
    const rig = await doorAndMonitor(t, [gym]);
    const pass = await kit.scanPass(t, { plan: 'gold' });
    await scanAt(rig.door, pass);
    kit.clock.advance(5 * 60_000);
    await rig.bind();
    const hold = await scanAt(rig.door, pass);
    expect(hold).toMatchObject({ kind: 'heads_up', reason: 'still_inside' });
    for (const [table, id] of [
      ['scanners', rig.monitor.id],
      ['scanning_sessions', rig.sessionId],
    ] as const)
      await run(
        kit.env.DB,
        `UPDATE ${table} SET settings = json_set(settings, '$.lookup', json('false')) WHERE id = ?`,
        [id],
      );
    const res = await overrideAs(rig.monitor.headers, hold.scanId as string, {});
    expect(res.status).toBe(200);
    expect((await bodyOf(res)).kind).toBe('ok');
    const picked = await act(rig.monitor.headers, { passId: pass.id, method: 'manual' });
    expect(picked.status).toBe(403);
  });
});
