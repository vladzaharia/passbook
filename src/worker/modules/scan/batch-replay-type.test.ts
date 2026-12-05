import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { codeOf } from './test-kit.ts';
import { seedTypeChange } from './type-change-test-fixtures.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const MIN = 60_000;
const count = async (sql: string, params: SqlValue[] = []) =>
  (await first<{ n: number }>(kit.env.DB, sql, params))?.n ?? 0;

describe('a re-sent read the server acted on but never recorded', () => {
  it('answers its first run after a type switch: no second scan, nothing refused', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const at = TEST_NOW - 10 * MIN;
    const read = item(pass.scanCode ?? '', { clientTs: at - 5 * MIN });
    const [first1] = (await batchOf(await batch(scanner.headers, [read]))).items;
    expect(first1?.outcome.kind).toBe('ok');
    // The first run stopped between the scan and its offline record.
    await run(kit.env.DB, 'DELETE FROM scan_offline_reads WHERE idempotency_key = ?', [
      read.idempotencyKey,
    ]);
    const id = await seedTypeChange(
      kit.env.DB,
      { id: scanner.id, orgId: kit.org.id },
      { from: 'scanner', to: 'customer', at, contactBefore: TEST_NOW - 60 * MIN },
    );
    const [again] = (await batchOf(await batch(scanner.headers, [read]))).items;
    expect(again?.outcome).toMatchObject({ kind: 'ok', scanId: first1?.outcome.scanId });
    expect(await count('SELECT COUNT(*) AS n FROM scans WHERE pass_id = ?', [pass.id])).toBe(1);
    expect(
      await count('SELECT refused_offline AS n FROM scanner_type_changes WHERE id = ?', [id]),
    ).toBe(0);
    expect(
      await all(kit.env.DB, 'SELECT reason FROM scan_offline_reads WHERE idempotency_key = ?', [
        read.idempotencyKey,
      ]),
    ).not.toContainEqual({ reason: 'DEVICE_TYPE_CHANGED' });
  });
});

describe('an unlisted kiosk read', () => {
  it('leaves no scan, no effect and no webhook, and is only recorded refused', async () => {
    const tpl = await ticketTemplate();
    const kiosk = await pairKiosk(kit, tpl, { direction: 'in' }, { settings: LIST });
    const pass = await kit.scanPass(tpl);
    const webhooks = await count('SELECT COUNT(*) AS n FROM webhook_deliveries');
    const events = () =>
      count('SELECT COUNT(*) AS n FROM pass_events WHERE pass_id = ?', [pass.id]);
    const before = await events();
    const read = item(codeOf(pass).code);
    const res = await kit.post(kiosk.headers, '/kiosk/batch', { items: [read] });
    expect(res.status).toBe(200);
    expect(await count('SELECT COUNT(*) AS n FROM scans WHERE pass_id = ?', [pass.id])).toBe(0);
    expect(await events()).toBe(before);
    expect(await count('SELECT COUNT(*) AS n FROM outbox WHERE pass_id = ?', [pass.id])).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM webhook_deliveries')).toBe(webhooks);
    expect(
      await all(
        kit.env.DB,
        'SELECT door, scan_id FROM scan_offline_reads WHERE idempotency_key = ?',
        [read.idempotencyKey],
      ),
    ).toEqual([{ door: 'refused', scan_id: null }]);
  });
});
