import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { CHECK_IN, kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { codeOf, key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let tpl: string;
let t0 = 0;

const setPaused = (id: string, at: number | null) =>
  run(kit.env.DB, 'UPDATE scanners SET paused_at = ?, updated_at = ? WHERE id = ?', [
    at,
    kit.clock.now(),
    id,
  ]);
const scansOf = (passId: string) =>
  all<{ via: string | null }>(kit.env.DB, 'SELECT via FROM scans WHERE pass_id = ?', [passId]);

beforeAll(async () => {
  await setupActionFixture();
  t0 = kit.clock.now();
});
beforeEach(async () => {
  tpl = await kit.scanTemplate('Ticket', { actions: [CHECK_IN] });
});
afterEach(() => kit.clock.set(t0));

describe('POST /scan/kiosk/batch pause history', () => {
  it('refuses a read taken while paused and admits one taken outside the window', async () => {
    const kiosk = await pairKiosk(
      kit,
      tpl,
      { direction: 'in' },
      { settings: { offline: true, whenOffline: 'list' } },
    );
    const held = await kit.scanPass(tpl);
    const free = await kit.scanPass(tpl);
    const near1 = await kit.scanPass(tpl);
    const near2 = await kit.scanPass(tpl);
    const r = (await (await kit.get(kiosk.headers, '/kiosk/roster')).json()) as {
      asOf: number;
      validUntil: number;
      sig: string;
    };
    const roster = { asOf: r.asOf, validUntil: r.validUntil, sig: r.sig };
    const base = kit.clock.now();
    const pausedAt = base + 1_000;
    const resumedAt = pausedAt + 20 * 60_000;
    kit.clock.set(pausedAt);
    await setPaused(kiosk.id, pausedAt);
    const read = (pass: typeof held, at: number) => ({
      idempotencyKey: key(),
      code: codeOf(pass).code,
      method: 'camera' as const,
      clientTs: at,
    });
    const during = read(held, pausedAt + 10 * 60_000);
    const beforePause = read(near1, pausedAt - 2_000);
    kit.clock.set(resumedAt);
    await setPaused(kiosk.id, null);
    const afterResume = read(near2, resumedAt + 2_000);
    const after = read(free, resumedAt + 3_000);
    const windows = await all<{ paused_at: number; resumed_at: number | null }>(
      kit.env.DB,
      'SELECT paused_at, resumed_at FROM scan_kiosk_pauses WHERE scanner_id = ?',
      [kiosk.id],
    );
    expect(windows).toEqual([{ paused_at: pausedAt, resumed_at: resumedAt }]);

    kit.clock.set(resumedAt + 4_000);
    const res = await kit.post(kiosk.headers, '/kiosk/batch', {
      items: [during, beforePause, afterResume, after],
      roster,
    });
    expect(res.status).toBe(200);
    expect(await scansOf(held.id)).toEqual([]);
    for (const p of [free, near1, near2])
      expect(await scansOf(p.id)).toEqual([{ via: 'kiosk_scan' }]);
    const rows = await all<{
      idempotency_key: string;
      reason: string | null;
      scan_id: string | null;
    }>(
      kit.env.DB,
      'SELECT idempotency_key, reason, scan_id FROM scan_offline_reads WHERE scanner_id = ?',
      [kiosk.id],
    );
    const byKey = new Map(rows.map((x) => [x.idempotency_key, x]));
    expect(byKey.get(during.idempotencyKey)).toMatchObject({
      reason: 'KIOSK_PAUSED',
      scan_id: null,
    });
    expect(byKey.get(after.idempotencyKey)?.scan_id).not.toBeNull();

    // A re-send of the held read keeps its first answer, with or without the roster.
    const again = await kit.post(kiosk.headers, '/kiosk/batch', { items: [during] });
    expect(await again.json()).toEqual({
      items: [{ idempotencyKey: during.idempotencyKey, synced: true }],
    });
    expect(await scansOf(held.id)).toEqual([]);
  });
});
