import { expect, it } from 'vitest';
import { stageLegacyScanCode } from '../../../../test/helpers/legacy-scan-code.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { finishCredentialTransfer, startCredentialTransfer } from './credential-transfer.ts';
import { setupKit } from './pass-test-fixtures.ts';

const system = { type: 'system', id: null } as const;
const target = { holderEmail: 'legacy-next@example.test', ownerUserId: null } as const;

let n = 0;
const legacyCode = () =>
  `LEGACYTRANSFER${String(++n).padStart(4, '0')}${Date.now().toString(36).toUpperCase()}`
    .slice(0, 26)
    .padEnd(26, 'A');

it('lets a credential transfer finish on a row that still holds a plaintext code, and the row ends on its digest', async () => {
  const kit = await setupKit();
  const pass = await kit.pass();
  await stageLegacyScanCode(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [
    legacyCode(),
    pass.id,
  ]);
  await run(kit.env.DB, 'DELETE FROM pass_scan_code_seals WHERE pass_id = ?', [pass.id]);
  const expected = await getHolderPass(kit.env.DB, pass.id, null);
  if (!expected) throw new Error('Missing holder source');
  const ctx = jobCtxOf(kit);
  const started = await startCredentialTransfer(ctx, system, pass.id, target, null, {
    kind: 'tenant-holder',
    expected,
  });
  if (started.state === 'pending') await finishCredentialTransfer(ctx, started.transferId);
  const row = await first<{ scan_code: string; n: number }>(
    kit.env.DB,
    `SELECT p.scan_code, (SELECT count(*) FROM pass_credential_transfers t
       WHERE t.pass_id = p.id AND t.state = 'completed') AS n FROM passes p WHERE p.id = ?`,
    [pass.id],
  );
  expect(row?.n).toBe(1);
  expect(row?.scan_code).toMatch(/^[0-9a-f]{64}$/);
});

it('still refuses a rotation of a plaintext row when no transfer is pending', async () => {
  const kit = await setupKit();
  const pass = await kit.pass();
  await stageLegacyScanCode(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [
    legacyCode(),
    pass.id,
  ]);
  await expect(
    kit.env.DB.prepare(
      'UPDATE passes SET scan_code = ?, version = version + 1, credential_generation = credential_generation + 1 WHERE id = ?',
    )
      .bind('a'.repeat(64), pass.id)
      .run(),
  ).rejects.toThrow();
});
