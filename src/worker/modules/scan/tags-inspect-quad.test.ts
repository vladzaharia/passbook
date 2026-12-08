import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { type TagScanFixture, tagScanFixture } from './tags-scan-test-fixtures.ts';

let f: TagScanFixture;
beforeAll(async () => {
  f = await tagScanFixture();
});

describe('a tag is never assigned through a replaced code', () => {
  it('a retired QuadCode names no pass', async () => {
    const mgr = await f.kit.staff('manager');
    const s = await f.desk();
    const { pass } = await f.pass();
    const row = await first<{ org_id: string }>(
      f.kit.env.DB,
      'SELECT org_id FROM passes WHERE id = ?',
      [pass.id],
    );
    const text = await quadCodeOfPass(f.kit.ctx, {
      id: pass.id,
      orgId: row?.org_id ?? '',
      mode: 'live',
      scanCodeDigest: pass.scanCodeDigest,
    });
    expect(text).toBeTruthy();
    await run(f.kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = ? WHERE pass_id = ?', [
      f.kit.clock.now(),
      pass.id,
    ]);
    const res = await f.bind(s, {
      card: { code: text, method: 'manual' },
      tag: f.read(),
      approval: { staffId: mgr.id, pin: mgr.pin },
    });
    expect(await res.clone().json()).toMatchObject({ code: 'PASS_NOT_FOUND' });
    expect(res.status).toBe(404);
  });

  it('a typed code that names no pass counts on the org budget', async () => {
    const mgr = await f.kit.staff('manager');
    const s = await f.desk();
    const { pass } = await f.pass();
    const text = await quadCodeOfPass(f.kit.ctx, {
      id: pass.id,
      orgId: f.kit.org.id,
      mode: 'live',
      scanCodeDigest: pass.scanCodeDigest,
    });
    const gone = `${(text ?? '').slice(0, -1)}${text?.endsWith('2') ? '3' : '2'}`;
    const now = f.kit.clock.now();
    const key = `quad:miss:h:${f.kit.org.id}:live`;
    const count = async () =>
      (
        await first<{ count: number }>(
          f.kit.env.DB,
          'SELECT count FROM counters WHERE key = ? AND window_start = ?',
          [key, now - (now % 3_600_000)],
        )
      )?.count ?? 0;
    const before = await count();
    const res = await f.bind(s, {
      card: { code: gone, method: 'manual' },
      approval: { staffId: mgr.id, pin: mgr.pin },
    });
    expect(res.status).toBe(404);
    expect(await count()).toBe(before + 1);
  });
});
