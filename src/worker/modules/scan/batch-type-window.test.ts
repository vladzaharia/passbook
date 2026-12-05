import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { all, first, run } from '../../platform/db.ts';
import { act, kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { key } from './test-kit.ts';
import { seedTypeChange } from './type-change-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const MIN = 60_000;

async function switched(from: DeviceType, to: DeviceType, at: number, contactBefore: number) {
  const tpl = await ticketTemplate();
  const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
  const id = await seedTypeChange(
    kit.env.DB,
    { id: scanner.id, orgId: kit.org.id },
    { from, to, at, contactBefore },
  );
  return { tpl, scanner, id };
}

const sync = async (headers: Record<string, string>, code: string, clientTs: number) => {
  const it = item(code, { clientTs });
  const [only] = (await batchOf(await batch(headers, [it]))).items;
  const row = await first<{ reason: string | null }>(
    kit.env.DB,
    'SELECT reason FROM scan_offline_reads WHERE idempotency_key = ?',
    [it.idempotencyKey],
  );
  return { kind: only?.outcome.kind, reason: only?.outcome.reason, recorded: row?.reason };
};
const refused = async (id: string) =>
  (
    await first<{ refused_offline: number }>(
      kit.env.DB,
      'SELECT refused_offline FROM scanner_type_changes WHERE id = ?',
      [id],
    )
  )?.refused_offline;

describe('queued reads across a type switch', () => {
  it('same class: accepts inside the window, refuses after the switch and before contact', async () => {
    const at = TEST_NOW - 10 * MIN;
    const { tpl, scanner, id } = await switched('scanner', 'operator', at, TEST_NOW - 60 * MIN);
    const [a, b, c] = [await kit.scanPass(tpl), await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const inside = await sync(scanner.headers, a.scanCode ?? '', at - 5 * MIN);
    expect(inside.kind).toBe('ok');
    const after = await sync(scanner.headers, b.scanCode ?? '', at + MIN);
    expect(after).toMatchObject({
      kind: 'heads_up',
      reason: 'ended',
      recorded: 'DEVICE_TYPE_CHANGED',
    });
    const before = await sync(scanner.headers, c.scanCode ?? '', TEST_NOW - 90 * MIN);
    expect(before.recorded).toBe('DEVICE_TYPE_CHANGED');
    expect(await refused(id)).toBe(2);
  });

  it('across a class: a Customer screen drains inside the window, the rest is refused and counted once', async () => {
    const at = TEST_NOW - 10 * MIN;
    const { tpl, scanner, id } = await switched('scanner', 'customer', at, TEST_NOW - 60 * MIN);
    await run(kit.env.DB, "UPDATE scanners SET device_role = 'customer' WHERE id = ?", [
      scanner.id,
    ]);
    const [a, b] = [await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const inside = await sync(scanner.headers, a.scanCode ?? '', at - 5 * MIN);
    expect(inside, JSON.stringify(inside)).toMatchObject({ kind: 'ok' });
    const late = item(b.scanCode ?? '', { clientTs: at + MIN });
    for (let i = 0; i < 2; i++) {
      const [only] = (await batchOf(await batch(scanner.headers, [late]))).items;
      expect(only?.outcome).toMatchObject({ kind: 'heads_up', reason: 'ended' });
    }
    expect(await refused(id)).toBe(1);
    expect(
      await all(kit.env.DB, 'SELECT reason FROM scan_offline_reads WHERE idempotency_key = ?', [
        late.idempotencyKey,
      ]),
    ).toEqual([{ reason: 'DEVICE_TYPE_CHANGED' }]);
  });

  it('a Customer screen with no switch behind a read never scans: ended, nothing counted', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    await run(kit.env.DB, "UPDATE scanners SET device_role = 'customer' WHERE id = ?", [
      scanner.id,
    ]);
    const pass = await kit.scanPass(tpl);
    const result = await sync(scanner.headers, pass.scanCode ?? '', TEST_NOW - MIN);
    expect(result).toMatchObject({ kind: 'heads_up', reason: 'ended' });
  });

  it('a change the device already applied before the read judges nothing', async () => {
    const at = TEST_NOW - 10 * MIN;
    const { tpl, scanner, id } = await switched('scanner', 'customer', at, TEST_NOW - 60 * MIN);
    await run(
      kit.env.DB,
      'UPDATE scanner_type_changes SET applied_at = ?, applied_ok = 1 WHERE id = ?',
      [at + MIN, id],
    );
    const pass = await kit.scanPass(tpl);
    expect((await sync(scanner.headers, pass.scanCode ?? '', at + 2 * MIN)).kind).toBe('ok');
    expect(await refused(id)).toBe(0);
  });

  it('no answer ever: reads after the bounded window are judged normally', async () => {
    const { tpl, scanner, id } = await switched('scanner', 'operator', TEST_NOW - 30 * 60 * MIN, 0);
    const pass = await kit.scanPass(tpl);
    expect((await sync(scanner.headers, pass.scanCode ?? '', TEST_NOW - 2 * 60 * MIN)).kind).toBe(
      'ok',
    );
    expect(await refused(id)).toBe(0);
  });

  it('a superseded change closes at its successor', async () => {
    const tplId = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tplId], settings: LIST });
    const who = { id: scanner.id, orgId: kit.org.id };
    await seedTypeChange(kit.env.DB, who, {
      from: 'scanner',
      to: 'operator',
      at: TEST_NOW - 50 * 60 * MIN,
    });
    await seedTypeChange(kit.env.DB, who, {
      from: 'operator',
      to: 'scanner',
      at: TEST_NOW - 30 * 60 * MIN,
    });
    const pass = await kit.scanPass(tplId);
    expect((await sync(scanner.headers, pass.scanCode ?? '', TEST_NOW - 2 * 60 * MIN)).kind).toBe(
      'ok',
    );
  });

  it('a later change refuses a read dated before its last contact, which an earlier change would accept', async () => {
    const tplId = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tplId], settings: LIST });
    const who = { id: scanner.id, orgId: kit.org.id };
    await seedTypeChange(kit.env.DB, who, {
      from: 'scanner',
      to: 'operator',
      at: TEST_NOW - 50 * MIN,
    });
    await seedTypeChange(kit.env.DB, who, {
      from: 'operator',
      to: 'customer',
      at: TEST_NOW - 30 * MIN,
      contactBefore: TEST_NOW - 50 * MIN,
    });
    const pass = await kit.scanPass(tplId);
    expect(
      (await sync(scanner.headers, pass.scanCode ?? '', TEST_NOW - 2 * 60 * MIN)).recorded,
    ).toBe('DEVICE_TYPE_CHANGED');
  });

  it.each(['paused', 'ended'])(
    'a crossed read in a %s session still answers its outcomes',
    async (status) => {
      const at = TEST_NOW - 10 * MIN;
      const { tpl, scanner, id } = await switched('scanner', 'customer', at, TEST_NOW - 60 * MIN);
      const sessionId = (
        await first<{ session_id: string }>(
          kit.env.DB,
          'SELECT session_id FROM scanner_type_changes WHERE id = ?',
          [id],
        )
      )?.session_id;
      const pass = await kit.scanPass(tpl);
      const it = item(pass.scanCode ?? '', { clientTs: at + MIN });
      await run(kit.env.DB, 'UPDATE scanning_sessions SET status = ? WHERE id = ?', [
        status,
        sessionId ?? '',
      ]);
      try {
        const res = await batch(scanner.headers, [it]);
        expect(res.status, await res.clone().text()).toBe(200);
        const [only] = (await batchOf(res)).items;
        expect(only?.outcome).toMatchObject({ kind: 'heads_up', reason: 'ended' });
      } finally {
        await run(kit.env.DB, "UPDATE scanning_sessions SET status = 'active' WHERE id = ?", [
          sessionId ?? '',
        ]);
      }
      expect(
        (
          await first<{ reason: string }>(
            kit.env.DB,
            'SELECT reason FROM scan_offline_reads WHERE idempotency_key = ?',
            [it.idempotencyKey],
          )
        )?.reason,
      ).toBe('DEVICE_TYPE_CHANGED');
    },
  );

  it('a contact after the switch closes the window: same class judges normally, a Customer screen still makes no scan', async () => {
    const at = TEST_NOW - 3 * 60 * MIN;
    const same = await switched('scanner', 'operator', at, TEST_NOW - 5 * 60 * MIN);
    await run(kit.env.DB, 'UPDATE scanners SET contact_at = ? WHERE id = ?', [
      TEST_NOW - 2 * 60 * MIN,
      same.scanner.id,
    ]);
    const p1 = await kit.scanPass(same.tpl);
    expect((await sync(same.scanner.headers, p1.scanCode ?? '', TEST_NOW - 30 * MIN)).kind).toBe(
      'ok',
    );
    const cross = await switched('scanner', 'customer', at, TEST_NOW - 5 * 60 * MIN);
    await run(kit.env.DB, 'UPDATE scanners SET contact_at = ? WHERE id = ?', [
      TEST_NOW - 2 * 60 * MIN,
      cross.scanner.id,
    ]);
    await run(kit.env.DB, "UPDATE scanners SET device_role = 'customer' WHERE id = ?", [
      cross.scanner.id,
    ]);
    const p2 = await kit.scanPass(cross.tpl);
    expect(await sync(cross.scanner.headers, p2.scanCode ?? '', TEST_NOW - 30 * MIN)).toMatchObject(
      {
        kind: 'heads_up',
        reason: 'ended',
      },
    );
  });

  it('an unfinished claim for the key does not exempt a read from the type window', async () => {
    const at = TEST_NOW - 10 * MIN;
    const { tpl, scanner, id } = await switched('scanner', 'customer', at, TEST_NOW - 60 * MIN);
    const pass = await kit.scanPass(tpl);
    const k = key();
    await act(
      scanner.headers,
      { code: pass.scanCode ?? '', method: 'camera' },
      { idempotencyKey: k },
    );
    await run(kit.env.DB, "UPDATE scans SET state = 'pending' WHERE idempotency_key = ?", [k]);
    const [only] = (
      await batchOf(
        await batch(scanner.headers, [
          item(pass.scanCode ?? '', { idempotencyKey: k, clientTs: at + 5 * MIN }),
        ]),
      )
    ).items;
    expect(only?.outcome).toMatchObject({ kind: 'heads_up', reason: 'ended' });
    expect(await refused(id)).toBe(1);
  });
});
