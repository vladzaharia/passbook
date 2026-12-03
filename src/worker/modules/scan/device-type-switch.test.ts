import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { columnsOf, DEVICE_TYPES } from '../../../shared/scan-roles.ts';
import { all, first } from '../../platform/db.ts';
import { HISTORY, typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, switchTo, stored, deviceAs, revisionOf, setPlan, path } = t;
beforeAll(() => t.setup());
const sessionId = () => t.sessionId;

const PAIRS = DEVICE_TYPES.flatMap((from) =>
  DEVICE_TYPES.filter((to) => to !== from && from !== 'monitor' && to !== 'monitor').map(
    (to) => [from, to] as const,
  ),
);

describe('POST /scanning-sessions/{id}/devices/{deviceId}/type', () => {
  it.each(PAIRS)('switches %s to %s in place', async (from, to) => {
    const id = await deviceAs(from, `${from}-${to}`);
    const res = await switchTo(id, to);
    expect(res.status, await res.clone().text()).toBe(200);
    const row = await stored(id);
    expect(row?.device_role).toBe(columnsOf(to).deviceRole);
    expect(row?.surface).toBe(columnsOf(to).surface);
    const history = await all<{ from_type: string; to_type: string }>(
      fx.kit.env.DB,
      `SELECT from_type, to_type FROM ${HISTORY} WHERE scanner_id = ? ORDER BY at DESC, rowid DESC`,
      [id],
    );
    expect(history[0]).toEqual({ from_type: from, to_type: to });
  });

  it('switches monitor and scanner both ways', async () => {
    const id = await deviceAs('scanner', 'to-monitor');
    expect((await switchTo(id, 'monitor')).status).toBe(200);
    expect((await stored(id))?.device_role).toBe(columnsOf('monitor').deviceRole);
    expect((await switchTo(id, 'scanner')).status).toBe(200);
    expect((await stored(id))?.device_role).toBe(columnsOf('scanner').deviceRole);
  });

  it('the same type changes nothing and writes no history', async () => {
    const id = await deviceAs('operator', 'same');
    const before = await revisionOf(id);
    const res = await switchTo(id, 'operator');
    expect(res.status).toBe(200);
    expect(await revisionOf(id)).toBe(before);
    const n = await first<{ n: number }>(
      fx.kit.env.DB,
      `SELECT COUNT(*) n FROM ${HISTORY} WHERE scanner_id = ? AND to_type = 'operator' AND from_type = 'operator'`,
      [id],
    );
    expect(n?.n).toBe(0);
  });

  it('a stale revision is 409', async () => {
    const id = await deviceAs('scanner', 'stale');
    const res = await fx.call('POST', `${path(id)}/type`, { type: 'operator', revision: 1 });
    await expectProblem(res, 409, 'SCANNING_DEVICE_CHANGED');
    expect((await stored(id))?.device_role).toBe(columnsOf('scanner').deviceRole);
  });

  it('a type the plan lacks is refused and changes nothing', async () => {
    const id = await deviceAs('scanner', 'plan');
    await setPlan('starter');
    const res = await switchTo(id, 'customer');
    await setPlan('business');
    await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
    expect((await stored(id))?.device_role).toBe(columnsOf('scanner').deviceRole);
  });

  it('another org finds no such device', async () => {
    const id = await deviceAs('scanner', 'other-org');
    const res = await fx.call('POST', `${path(id)}x/type`, {
      type: 'operator',
      revision: 1,
    });
    await expectProblem(res, 404, 'SCANNING_DEVICE_NOT_FOUND');
  });

  it('a switch to a Kiosk puts the device under the kiosk gate, and away takes it off', async () => {
    const made = await fx.device(sessionId(), 'gate');
    const headers = await fx.pair(made.pairing?.code ?? '');
    const call = (m: string, p: string) =>
      fx.call(m, p, undefined, { ...headers, origin: headers.origin });
    await expectProblem(await call('GET', '/scan/kiosk/config'), 403, 'KIOSK_ONLY');
    expect((await switchTo(made.id, 'kiosk')).status).toBe(200);
    expect((await call('GET', '/scan/kiosk/config')).status).toBe(200);
    expect((await switchTo(made.id, 'scanner')).status).toBe(200);
    await expectProblem(await call('GET', '/scan/kiosk/config'), 403, 'KIOSK_ONLY');
  });
});
