import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { all, first } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { seedTypeChange } from './type-change-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const MIN = 60_000;

describe('a Scanner switched to Kiosk drains its queue through /batch', () => {
  it('takes the read made before the switch, refuses and counts the one after', async () => {
    const tpl = await ticketTemplate();
    const kiosk = await pairKiosk(kit, tpl, { direction: 'in' }, { settings: LIST });
    const at = TEST_NOW - 10 * MIN;
    const id = await seedTypeChange(
      kit.env.DB,
      { id: kiosk.id, orgId: kit.org.id },
      { from: 'scanner', to: 'kiosk', at, contactBefore: TEST_NOW - 60 * MIN },
    );
    const [a, b] = [await kit.scanPass(tpl), await kit.scanPass(tpl)];
    const before = item(a.scanCode ?? '', { clientTs: at - 5 * MIN });
    const after = item(b.scanCode ?? '', { clientTs: at + MIN });
    const res = await batch(kiosk.headers, [before, after]);
    expect(res.status).toBe(200);
    const items = (await batchOf(res)).items;
    expect(items.find((i) => i.idempotencyKey === before.idempotencyKey)?.outcome.kind).toBe('ok');
    expect(items.find((i) => i.idempotencyKey === after.idempotencyKey)?.outcome).toMatchObject({
      kind: 'heads_up',
      reason: 'ended',
    });
    expect(
      (
        await first<{ refused_offline: number }>(
          kit.env.DB,
          'SELECT refused_offline AS refused_offline FROM scanner_type_changes WHERE id = ?',
          [id],
        )
      )?.refused_offline,
    ).toBe(1);
    expect(
      await all(kit.env.DB, 'SELECT reason FROM scan_offline_reads WHERE idempotency_key = ?', [
        after.idempotencyKey,
      ]),
    ).toEqual([{ reason: 'DEVICE_TYPE_CHANGED' }]);
  });

  it('a Kiosk that was never switched makes no new read through /batch', async () => {
    const tpl = await ticketTemplate();
    const kiosk = await pairKiosk(kit, tpl, { direction: 'in' }, { settings: LIST });
    const pass = await kit.scanPass(tpl);
    const read = item(pass.scanCode ?? '', { clientTs: TEST_NOW - MIN });
    const [only] = (await batchOf(await batch(kiosk.headers, [read]))).items;
    expect(only?.outcome).toMatchObject({ kind: 'heads_up', reason: 'ended' });
  });
});
