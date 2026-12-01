import { beforeEach, describe, expect, it } from 'vitest';
import { countD1 } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { removePass } from '../passes/remove.ts';
import { updatePass } from '../passes/service.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';

let kit: ScanKit;
let templateId: string;
const admin = { type: 'user', id: 'admin-1' } as const;
const rows = (passId: string) =>
  all<{ kind: string; key: string }>(
    kit.env.DB,
    'SELECT kind, key FROM scan_kiosk_lookup_keys WHERE pass_id = ? ORDER BY kind',
    [passId],
  );
const edit = (passId: string, input: { memberName: string }) =>
  updatePass(jobCtxOf(kit), admin, passId, { input, notify: false }, { scope: null });

beforeEach(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

describe('find me keys through a publish', () => {
  it('leaves a removed pass with no keys', async () => {
    const pass = await kit.scanPass(templateId, {}, { holderEmail: 'anna@example.com' });
    expect(await rows(pass.id)).toHaveLength(1);
    await removePass(jobCtxOf(kit), admin, pass.id, {}, null);
    expect(await rows(pass.id)).toHaveLength(0);
  });

  it('heals missing and stale keys on a publish that does not change them', async () => {
    const pass = await kit.scanPass(templateId, {}, { holderEmail: 'anna@example.com' });
    const good = await rows(pass.id);
    await run(kit.env.DB, 'DELETE FROM scan_kiosk_lookup_keys WHERE pass_id = ?', [pass.id]);
    await edit(pass.id, { memberName: 'Anna P' });
    expect(await rows(pass.id)).toEqual(good);
    await run(kit.env.DB, 'UPDATE scan_kiosk_lookup_keys SET key = ? WHERE pass_id = ?', [
      'stale',
      pass.id,
    ]);
    await edit(pass.id, { memberName: 'Anna Q' });
    expect(await rows(pass.id)).toEqual(good);
  });

  it('writes nothing when the stored keys already match', async () => {
    const pass = await kit.scanPass(templateId, {}, { holderEmail: 'anna@example.com' });
    const original = kit.env.DB;
    const counted = countD1(original);
    Object.assign(kit.env, { DB: counted.db });
    try {
      await edit(pass.id, { memberName: 'Anna R' });
    } finally {
      Object.assign(kit.env, { DB: original });
    }
    const writes = counted
      .tripLog()
      .flat()
      .filter((q) => q.includes('scan_kiosk_lookup_keys') && /^(DELETE|INSERT)/.test(q.trim()));
    expect(writes).toEqual([]);
  });
});
