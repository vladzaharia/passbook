import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { DeviceType } from '../../../shared/scan-roles.ts';
import { first, run } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { HISTORY, typeSwitchFixture } from '../scan/device-type-switch-test-fixtures.ts';

const refuse = vi.hoisted(() => ({ code: null as string | null }));
vi.mock('../scan/device-type-applied.ts', async (original) => {
  const real = await original<typeof import('../scan/device-type-applied.ts')>();
  return {
    ...real,
    recordApplied: (...args: Parameters<typeof real.recordApplied>) => {
      if (refuse.code === 'NOT_AN_APP_ERROR') return Promise.reject(new Error('boom'));
      if (refuse.code) return Promise.reject(new AppError(refuse.code, 409, 'refused'));
      return real.recordApplied(...args);
    },
  };
});

const t = typeSwitchFixture();
const { fx } = t;
beforeAll(async () => {
  await t.setup('Applied');
  await t.setPlan('enterprise');
});

const caps = {
  width: 1024,
  height: 768,
  touch: true,
  camera: 'available',
  keyboard: false,
  nativeBarcode: false,
  surfaces: ['phone'],
  preferred: 'phone',
};
const beat = (headers: Record<string, string>, applied: unknown) =>
  fx.call(
    'POST',
    '/scan/kiosk/heartbeat',
    { screen: 'home', camera: 'available', applied },
    headers,
  );
const device = (headers: Record<string, string>, applied: unknown) =>
  fx.call('POST', '/scan/device', { capabilities: caps, applied }, headers);

/** A paired device switched through the real route; its newest change is the row under test. */
async function switched(to: DeviceType, name: string) {
  const made = await fx.device(t.sessionId, name);
  const headers = await fx.pair(made.pairing?.code ?? '');
  const res = await t.switchTo(made.id, to);
  expect(res.status, await res.clone().text()).toBe(200);
  const row = () =>
    first<Record<string, unknown>>(
      fx.kit.env.DB,
      `SELECT id, epoch_before, applied_at, applied_ok, applied_reason, fallback FROM ${HISTORY}
       WHERE scanner_id = ? ORDER BY at DESC, id DESC LIMIT 1`,
      [made.id],
    );
  const epoch = Number((await row())?.epoch_before) + 1;
  return { id: made.id, headers, row, epoch };
}

describe.each([
  ['heartbeat', 'kiosk', beat],
  ['POST /scan/device', 'operator', device],
] as const)('applied through %s', (_n, to, send) => {
  const a = (epoch: number, over: Record<string, unknown> = {}) => ({
    type: to,
    configEpoch: epoch,
    ok: true,
    ...over,
  });

  it('stores ok', async () => {
    const d = await switched(to, `ok-${to}`);
    const res = await send(d.headers, a(d.epoch));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await d.row()).toMatchObject({ applied_at: fx.kit.clock.now(), applied_ok: 1 });
  });

  it('stores a failure with its reason', async () => {
    const d = await switched(to, `fail-${to}`);
    await send(d.headers, a(d.epoch, { ok: false, reason: 'unsupported' }));
    expect(await d.row()).toMatchObject({ applied_ok: 0, applied_reason: 'unsupported' });
  });

  it('ignores a stale epoch and another type', async () => {
    const d = await switched(to, `stale-${to}`);
    await send(d.headers, a(d.epoch - 1));
    await send(d.headers, a(d.epoch, { type: 'customer' }));
    expect(await d.row()).toMatchObject({ applied_at: null, applied_ok: null });
  });

  it('ignores an epoch the server has not reached', async () => {
    const d = await switched(to, `ahead-${to}`);
    await send(d.headers, a(d.epoch + 1000));
    expect(await d.row()).toMatchObject({ applied_at: null, applied_ok: null });
  });

  it('keeps the first answer', async () => {
    const d = await switched(to, `first-${to}`);
    await send(d.headers, a(d.epoch));
    fx.kit.clock.advance(1000);
    await send(d.headers, a(d.epoch + 1, { ok: false, reason: 'error' }));
    expect(await d.row()).toMatchObject({ applied_ok: 1, applied_reason: null });
  });

  it('an unauthenticated request writes nothing', async () => {
    const d = await switched(to, `anon-${to}`);
    const res = await send({}, a(d.epoch));
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.status).toBeLessThan(404);
    expect(await d.row()).toMatchObject({ applied_at: null });
  });
});

describe('the answer fence', () => {
  it('stores the narrow fallback of an operator that is too small', async () => {
    const d = await switched('operator', 'narrow');
    const res = await device(d.headers, {
      type: 'operator',
      configEpoch: d.epoch,
      ok: true,
      fallback: 'scanner',
      reason: 'operator-too-small',
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await d.row()).toMatchObject({ applied_ok: 1, fallback: 'scanner' });
  });

  it('refuses a fallback on a type that has none', async () => {
    const d = await switched('operator', 'bad-fallback');
    const res = await device(d.headers, {
      type: 'operator',
      configEpoch: d.epoch,
      ok: true,
      fallback: 'kiosk',
    });
    expect(res.status).toBe(422);
    expect(await d.row()).toMatchObject({ applied_at: null, fallback: null });
  });

  it('another device cannot answer for this one', async () => {
    const d = await switched('operator', 'owner');
    const other = await switched('operator', 'bystander');
    await device(other.headers, { type: 'operator', configEpoch: d.epoch, ok: true });
    expect(await d.row()).toMatchObject({ applied_at: null, applied_ok: null });
  });

  it('a revoked device writes nothing', async () => {
    const d = await switched('operator', 'revoked');
    await run(fx.kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      fx.kit.clock.now(),
      d.id,
    ]);
    const res = await device(d.headers, { type: 'operator', configEpoch: d.epoch, ok: true });
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.status).toBeLessThan(404);
    expect(await d.row()).toMatchObject({ applied_at: null, applied_ok: null });
  });
});

describe('a kiosk beat whose answer is not stored', () => {
  it.each([
    'SCANNING_SESSION_PAUSED',
    'SCANNING_SESSION_ENDED',
    'SCAN_CONFIG_CHANGED',
    'NOT_AN_APP_ERROR',
  ])('answers 200 when the store fails with %s', async (code) => {
    const d = await switched('kiosk', `beat-${code}`);
    refuse.code = code;
    try {
      const res = await beat(d.headers, { type: 'kiosk', configEpoch: d.epoch, ok: true });
      expect(res.status, await res.clone().text()).toBe(200);
    } finally {
      refuse.code = null;
    }
    expect(await d.row()).toMatchObject({ applied_at: null });
  });
});

/** The trigger by name: the migration number is the integrator's to renumber. */
const HISTORY_GUARD = 'scanner_type_change_history';
describe('the history columns', () => {
  it('refuse an update', async () => {
    const d = await switched('kiosk', 'history');
    const names = (
      await fx.kit.env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='scanner_type_changes'",
      ).all()
    ).results.map((r) => r.name);
    expect(names).toContain('scanner_type_changes_history_fixed');
    await expect(
      run(fx.kit.env.DB, 'UPDATE scanner_type_changes SET at = at + 1 WHERE scanner_id = ?', [
        d.id,
      ]),
    ).rejects.toThrow(HISTORY_GUARD);
  });

  it.each([
    ['applied_ok', '1'],
    ['applied_at', '5'],
    ['applied_reason', "'x'"],
    ['fallback', "'x'"],
    ['refused_offline', '3'],
  ])('refuse an insert with %s already set', async (col, value) => {
    const d = await switched('kiosk', `born-${col}`);
    const sql = `INSERT INTO scanner_type_changes (id, org_id, mode, scanner_id, session_id, from_type, to_type, epoch_before, at, ${col})
      SELECT 'forged-${col}', org_id, mode, scanner_id, session_id, to_type, from_type, epoch_before, at + 1, ${value}
      FROM scanner_type_changes WHERE scanner_id = ? ORDER BY at DESC LIMIT 1`;
    await expect(run(fx.kit.env.DB, sql, [d.id])).rejects.toThrow(HISTORY_GUARD);
  });
});
