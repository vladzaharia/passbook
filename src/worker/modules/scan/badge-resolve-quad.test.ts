import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { QUAD_ORG_MISSES_PER_HOUR } from '../quad-codes/caps.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { seedRolling } from '../wallet-providers/rolling-google-test-fixtures.ts';
import { type ScanActor, scannerActor } from './actor.ts';
import { classifyBadgeCode } from './badge-classify.ts';
import { type ResolveKit, resolveKit } from './badge-resolve-test-fixtures.ts';
import { getScanner } from './repo-device.ts';

let bk: ResolveKit;
beforeAll(async () => {
  bk = await resolveKit();
});

const HOUR = 3_600_000;
const quadFor = async (pass: { id: string; orgId: string; mode: 'live' | 'test' }) => {
  const text = await quadCodeOfPass(bk.kit.ctx, {
    ...pass,
    scanCodeDigest: await scanCodeDigest(await bk.kit.codeOf(pass.id)),
  });
  if (!text) throw new Error('no quad');
  return text;
};
const hourKey = (org: string) => `quad:miss:h:${org}:live`;
const hourAt = () => bk.kit.clock.now() - (bk.kit.clock.now() % HOUR);

describe('badge read of a QuadCode', () => {
  it('a wedge read signs in', async () => {
    const { pass, staffId } = await bk.linked();
    const code = await quadFor(pass);
    expect(await bk.resolve({ code, method: 'wedge' })).toMatchObject({
      ok: true,
      passId: pass.id,
      staffId,
    });
  });

  it('a camera or NFC read is not a badge', async () => {
    const { pass } = await bk.linked();
    const code = await quadFor(pass);
    for (const method of ['camera', 'nfc']) {
      expect(await bk.resolve({ code, method })).toMatchObject({ ok: false });
    }
  });

  it('a paired kiosk never resolves one and spends no typed-entry budget', async () => {
    const { pass } = await bk.linked();
    const code = await quadFor(pass);
    const templateId = await bk.kit.scanTemplate('Kiosk', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const paired = await pairKiosk(bk.kit, templateId);
    const row = await getScanner(bk.db, paired.id);
    if (!row) throw new Error('no kiosk row');
    const kiosk: ScanActor = scannerActor(bk.kit.ctx, row, 'live', 'bearer', {
      event: null,
      templateIds: [templateId],
    });
    expect(kiosk.scanner?.deviceRole).toBe('kiosk');
    const count = async () =>
      (
        await first<{ count: number }>(
          bk.db,
          'SELECT count FROM counters WHERE key = ? AND window_start = ?',
          [hourKey(pass.orgId), hourAt()],
        )
      )?.count ?? 0;
    const before = await count();
    expect(
      await bk.resolve({ code, method: 'wedge' }, { burnAs: kiosk, deviceRole: 'kiosk' }),
    ).toMatchObject({
      ok: false,
    });
    const miss = `${code.slice(0, -1)}${code.endsWith('2') ? '3' : '2'}`;
    await bk.resolve({ code: miss, method: 'wedge' }, { burnAs: kiosk, deviceRole: 'kiosk' });
    expect(await count()).toBe(before);
  });

  it('classifying a quad-shaped read on a paired kiosk counts no miss and looks nothing up', async () => {
    const { pass } = await bk.linked();
    const code = await quadFor(pass);
    const templateId = await bk.kit.scanTemplate('Kiosk', {
      actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
    });
    const paired = await pairKiosk(bk.kit, templateId);
    const row = await getScanner(bk.db, paired.id);
    if (!row) throw new Error('no kiosk row');
    const kiosk = scannerActor(bk.kit.ctx, row, 'live', 'bearer', {
      event: null,
      templateIds: [templateId],
    });
    const count = async () =>
      (
        await first<{ count: number }>(
          bk.db,
          'SELECT count FROM counters WHERE key = ? AND window_start = ?',
          [hourKey(pass.orgId), hourAt()],
        )
      )?.count ?? 0;
    const before = await count();
    const miss = `${code.slice(0, -1)}${code.endsWith('2') ? '3' : '2'}`;
    expect(await classifyBadgeCode(bk.kit.ctx, kiosk, miss, 'wedge')).toBe(false);
    expect(await classifyBadgeCode(bk.kit.ctx, kiosk, code, 'wedge')).toBe(false);
    expect(await count()).toBe(before);
  });

  it('a rolling pass signs no one in by its static QuadCode', async () => {
    const { pass } = await bk.linked();
    const code = await quadFor(pass);
    await seedRolling(bk.kit, pass.id);
    expect(await bk.resolve({ code, method: 'wedge' })).toMatchObject({ ok: false });
  });

  it('a guest QuadCode is never a badge', async () => {
    const { pass } = await bk.linked();
    const code = await quadFor(pass);
    // Rows are immutable, so swap the pass row for a guest row with the same ref.
    const row = await first<Record<string, unknown>>(
      bk.db,
      "SELECT * FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass'",
      [pass.id],
    );
    if (!row) throw new Error('no quad row');
    await run(bk.db, 'DELETE FROM pass_quad_codes WHERE id = ?', [row.id as string]);
    const cols = Object.keys(row);
    await run(
      bk.db,
      `INSERT INTO pass_quad_codes (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
      cols.map((c) => (c === 'source' ? 'guest' : (row[c] as string | number | null))),
    );
    expect(await bk.resolve({ code, method: 'wedge' })).toMatchObject({ ok: false });
  });

  it('a miss counts on the org cap, and a full cap refuses', async () => {
    const { pass } = await bk.linked();
    const real = await quadFor(pass);
    const code = `${real.slice(0, -1)}${real.endsWith('2') ? '3' : '2'}`;
    const count = async () =>
      (
        await first<{ count: number }>(
          bk.db,
          'SELECT count FROM counters WHERE key = ? AND window_start = ?',
          [hourKey(pass.orgId), hourAt()],
        )
      )?.count ?? 0;
    const before = await count();
    expect(await bk.resolve({ code, method: 'wedge' })).toMatchObject({ ok: false });
    expect(await count()).toBe(before + 1);
    await run(
      bk.db,
      'INSERT OR REPLACE INTO counters (key, window_start, count) VALUES (?, ?, ?)',
      [hourKey(pass.orgId), hourAt(), QUAD_ORG_MISSES_PER_HOUR],
    );
    await expect(bk.resolve({ code, method: 'wedge' })).rejects.toMatchObject({ status: 429 });
  });
});
