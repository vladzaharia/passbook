import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { all, run } from '../../platform/db.ts';
import { withTrace } from './action-approval-budget-fixture.ts';
import { HISTORY, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, stored, deviceAs } = t;
beforeAll(() => t.setup('Guards'));
const db = () => fx.kit.env.DB;
const bulk = (body: object, headers?: Record<string, string>) =>
  fx.call('POST', `/scanning-sessions/${t.sessionId}/devices/type`, body, headers);
const audits = (ids: string[]) =>
  all<{ target_id: string }>(
    db(),
    `SELECT target_id FROM audit_log WHERE action = 'scanning.device_type_change'
       AND target_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
const untouched = async (ids: string[], before: number) => {
  for (const id of ids) expect((await stored(id))?.surface).toBe('phone');
  expect((await audits(ids)).length).toBe(before);
};

describe('the bulk switch’s guards', () => {
  it('a device of another session in the same org is a 404 and changes nothing', async () => {
    const mine = await deviceAs('scanner', 'g-mine');
    const sibling = await fx.parent('Sibling');
    const theirs = (await fx.device(sibling.id, 'g-theirs')).id;
    const res = await bulk({ deviceIds: [mine, theirs], type: 'operator' });
    await expectProblem(res, 404, 'SCANNING_DEVICE_NOT_FOUND');
    await untouched([mine, theirs], 0);
  });

  it.each([
    [
      'revoked',
      (id: string) => run(db(), 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [1, id]),
    ],
    [
      'moved to another session',
      async (id: string) => {
        const other = await fx.parent(`Moved ${id.slice(-4)}`);
        await run(db(), 'UPDATE scanning_devices SET session_id = ? WHERE scanner_id = ?', [
          other.id,
          id,
        ]);
      },
    ],
  ])(
    'a device %s between the read and the write is a 409 and nothing is written',
    async (_n, race) => {
      const ids = [await deviceAs('scanner', `r-${_n}-a`), await deviceAs('scanner', `r-${_n}-b`)];
      let raced = false;
      const { result } = await withTrace(
        fx.kit,
        {
          before: async (batch) => {
            if (raced || !batch.some(({ sql }) => sql.includes(HISTORY))) return;
            raced = true;
            await race(ids[1] ?? '');
          },
        },
        () => bulk({ deviceIds: ids, type: 'operator' }),
      );
      expect(raced).toBe(true);
      await expectProblem(result, 409, 'SCANNING_DEVICE_CHANGED');
      expect((await stored(ids[0] ?? ''))?.surface).toBe('phone');
      expect(await audits(ids)).toHaveLength(0);
    },
  );

  it('a replay of a key with a different body is refused', async () => {
    const ids = [await deviceAs('scanner', 'k-a'), await deviceAs('scanner', 'k-b')];
    const headers = { ...fx.fake.admin(), 'idempotency-key': 'bulk-body-change' };
    expect((await bulk({ deviceIds: ids, type: 'operator' }, headers)).status).toBe(200);
    const again = await bulk({ deviceIds: ids, type: 'scanner' }, headers);
    await expectProblem(again, 422, 'IDEMPOTENCY_KEY_REUSED');
    expect((await stored(ids[0] ?? ''))?.surface).toBe('operator');
  });

  it('an API key with scanning:write and scanning:manage switches, with no admin name', async () => {
    const ids = [await deviceAs('scanner', 'api-a')];
    fx.fake.bindApiKeys(fx.kit.env, fx.kit.clock);
    const key = fx.fake.apiKey({
      orgId: fx.kit.org.id,
      scopes: ['scanning:write', 'scanning:manage'] as never,
      mode: 'live',
    });
    const res = await bulk({ deviceIds: ids, type: 'operator' }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const out = (await res.json()) as { devices: { adminName: string | null }[] };
    expect(out.devices.every((d) => d.adminName === null)).toBe(true);
    const rows = await all<{ actor_user_id: string | null }>(
      db(),
      `SELECT actor_user_id FROM ${HISTORY} WHERE scanner_id = ?`,
      [ids[0] ?? ''],
    );
    expect(rows.at(-1)?.actor_user_id).toBeNull();
  });

  it('a duplicate id is refused', async () => {
    const id = await deviceAs('scanner', 'dup');
    const res = await bulk({ deviceIds: [id, id], type: 'operator' });
    expect(res.status).toBe(422);
    expect((await stored(id))?.surface).toBe('phone');
  });
});
