import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { all, first, run } from '../../platform/db.ts';
import { act, kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const MIN = 60_000;
void act;

async function switched(from: DeviceType, to: DeviceType, at: number, contactBefore: number) {
  const tpl = await ticketTemplate();
  const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
  // Seeded straight into the history; the tenant trigger would need a session and device row.
  await run(kit.env.DB, 'DROP TRIGGER IF EXISTS scanner_type_changes_tenant');
  const id = `chg-${scanner.id}`;
  await run(
    kit.env.DB,
    `INSERT INTO scanner_type_changes (id, org_id, mode, scanner_id, session_id, from_type, to_type, epoch_before, contact_before, at)
     VALUES (?, ?, 'live', ?, 's', ?, ?, 0, ?, ?)`,
    [id, kit.org.id, scanner.id, from, to, contactBefore, at],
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

  it('across a class: every queued read is refused and counted once', async () => {
    const at = TEST_NOW - 10 * MIN;
    const { tpl, scanner, id } = await switched('scanner', 'customer', at, TEST_NOW - 60 * MIN);
    const pass = await kit.scanPass(tpl);
    const it = item(pass.scanCode ?? '', { clientTs: at - 5 * MIN });
    for (let i = 0; i < 2; i++) {
      const [only] = (await batchOf(await batch(scanner.headers, [it]))).items;
      expect(only?.outcome).toMatchObject({ kind: 'heads_up', reason: 'ended' });
    }
    expect(await refused(id)).toBe(1);
    expect(
      await all(kit.env.DB, 'SELECT reason FROM scan_offline_reads WHERE idempotency_key = ?', [
        it.idempotencyKey,
      ]),
    ).toEqual([{ reason: 'DEVICE_TYPE_CHANGED' }]);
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
});
