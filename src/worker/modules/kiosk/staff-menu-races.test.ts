import { describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { atCommit, boundKiosk, codeFrom, menuKit, send } from './staff-menu-test-fixtures.ts';

const m = menuKit();

type Change = (db: D1Database, staffId: string, kioskId: string) => Promise<void>;
const changes: [string, Change, string, string][] = [
  [
    'the binding ends',
    async (db, _s, k) =>
      void (await run(db, 'UPDATE scanners SET staff_id = NULL, staff_since = NULL WHERE id = ?', [
        k,
      ])),
    'SCAN_STAFF_CHANGED',
    'SCAN_STAFF_CHANGED',
  ],
  [
    'the device sits idle past 60 s',
    async (db, _s, k) =>
      void (await run(
        db,
        'UPDATE scanners SET staff_seen_at = staff_seen_at - 120000 WHERE id = ?',
        [k],
      )),
    'SCAN_STAFF_CHANGED',
    'SCAN_STAFF_CHANGED',
  ],
  [
    'the person is disabled',
    async (db, s) =>
      void (await run(db, 'UPDATE scan_staff SET disabled_at = 1 WHERE id = ?', [s])),
    'SCAN_STAFF_CHANGED',
    'SCAN_STAFF_CHANGED',
  ],
  [
    'the config epoch moves',
    async (db, _s, k) =>
      void (await run(db, 'UPDATE scanners SET config_epoch = config_epoch + 1 WHERE id = ?', [k])),
    'SCAN_CONFIG_CHANGED',
    'SCAN_DEVICE_CHANGED',
  ],
];

describe('the binding ending between the guard and the write', () => {
  it.each(changes)('Unpair writes nothing when %s', async (_name, change, code) => {
    const { staff, k } = await boundKiosk(m(), 'manager');
    const res = await atCommit(
      m(),
      'revoked_reason',
      (db) => change(db, staff.id, k.id),
      () => send(m(), 'POST', '/kiosk/staff/exit', k.headers, { pin: staff.pin }),
    );
    expect([res.status, await codeFrom(res)]).toEqual([409, code]);
    const row = await first<{ revoked_at: number | null; revoked_reason: string | null }>(
      m().kit.env.DB,
      'SELECT revoked_at, revoked_reason FROM scanners WHERE id = ?',
      [k.id],
    );
    expect(row).toEqual({ revoked_at: null, revoked_reason: null });
    expect(
      await all(m().kit.env.DB, "SELECT 1 FROM audit_log WHERE action = 'scan.kiosk.unpair'"),
    ).toEqual([]);
  });

  it.each(changes)('self-pause writes nothing when %s', async (_name, change, _unpair, code) => {
    const { staff, k } = await boundKiosk(m(), 'manager');
    const res = await atCommit(
      m(),
      'paused_at',
      (db) => change(db, staff.id, k.id),
      () => send(m(), 'POST', '/kiosk/staff/pause', k.headers),
    );
    expect([res.status, await codeFrom(res)]).toEqual([409, code]);
    const row = await first<{ paused_at: number | null }>(
      m().kit.env.DB,
      'SELECT paused_at FROM scanners WHERE id = ?',
      [k.id],
    );
    expect(row?.paused_at).toBeNull();
    expect(
      await all(m().kit.env.DB, "SELECT 1 FROM audit_log WHERE action = 'scan.device.pause'"),
    ).toEqual([]);
  });
});
