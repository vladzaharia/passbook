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
      scanCode: pass.scanCode ?? '',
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
});
