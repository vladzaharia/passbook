import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import type * as SwitchModule from './device-type-switch.ts';
import { HISTORY, kioskBody, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const failures = vi.hoisted(() => ({ left: 0 }));
vi.mock('./device-type-switch.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof SwitchModule>();
  return {
    ...actual,
    resultOf: (...args: Parameters<typeof actual.resultOf>) => {
      if (failures.left > 0) {
        failures.left -= 1;
        return Promise.reject(new Error('read failed'));
      }
      return actual.resultOf(...args);
    },
  };
});

const t = typeSwitchFixture();
const { fx, deviceAs } = t;
beforeAll(() => t.setup('Retry'));
beforeEach(() => {
  failures.left = 0;
});
const db = () => fx.kit.env.DB;
const bulk = (body: object, headers?: Record<string, string>) =>
  fx.call('POST', `/scanning-sessions/${t.sessionId}/devices/type`, body, headers);
const rows = async (id: string) => ({
  audits: (
    await all(
      db(),
      `SELECT 1 FROM audit_log WHERE action = 'scanning.device_type_change' AND target_id = ?`,
      [id],
    )
  ).length,
  history: (await all(db(), `SELECT 1 FROM ${HISTORY} WHERE scanner_id = ?`, [id])).length,
});

describe('the bulk switch after the commit', () => {
  it('a read that fails once is retried and the batch succeeds', async () => {
    const id = await deviceAs('scanner', 'r-once');
    failures.left = 1;
    const res = await bulk({ deviceIds: [id], type: 'operator' });
    expect(res.status).toBe(200);
    expect(await rows(id)).toEqual({ audits: 1, history: 1 });
  });

  it('a read that fails twice, then a replay with kiosk settings, writes and audits nothing more', async () => {
    const id = await deviceAs('scanner', 'r-twice');
    const body = { deviceIds: [id], type: 'kiosk', kiosk: kioskBody };
    failures.left = 2;
    const first = await bulk(body);
    expect(first.status).toBe(500);
    const before = await rows(id);
    expect(before).toEqual({ audits: 1, history: 1 });
    const replay = await bulk(body);
    expect(replay.status, await replay.clone().text()).toBe(200);
    expect(await rows(id)).toEqual(before);
  });
});
