import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import type { IssuedPass } from '../passes/repo-map.ts';
import { barcodeHashOfCode, cleanCode } from './codes.ts';
import { credentialTombstoneRefsForInput } from './credential-input.ts';
import {
  codeOf,
  key,
  type ScanKit,
  setupScanKit,
  startScanCredentialTransfer,
} from './test-kit.ts';

let kit: ScanKit;
let templateId: string;
beforeAll(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Fast replay retired', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  });
});

/** Retire the presented code through another pass's real transfer (a shared barcode hash). */
async function retire(pass: IssuedPass, other: IssuedPass) {
  const input = codeOf(pass);
  const refs = await credentialTombstoneRefsForInput(kit.ctx, pass.orgId, pass.mode, input, false);
  const ref = refs.credentialTombstoneRefs[0];
  if (!ref) throw new Error('Missing credential reference');
  await run(kit.env.DB, 'UPDATE passes SET barcode_hash=?,revision=revision+1 WHERE id=?', [
    await barcodeHashOfCode(cleanCode(input.code)),
    other.id,
  ]);
  expect((await startScanCredentialTransfer(kit, other.id, { db: kit.env.DB })).state).toBe(
    'completed',
  );
  expect(
    await first(
      kit.env.DB,
      'SELECT 1 AS hit FROM pass_credential_tombstones WHERE credential_hash=?',
      [ref],
    ),
  ).toEqual({ hit: 1 });
}

describe('the fast claim answers a replay from the tombstone clear, not the keyset placeholder', () => {
  it('an abandoned claim is not reopened once its credential retired, as on main', async () => {
    const scanner = await kit.scanner({ templateIds: [templateId] });
    const pass = await kit.scanPass(templateId);
    const other = await kit.scanPass(templateId);
    const send = (idempotencyKey: string) =>
      kit.post(scanner.headers, '/actions', {
        input: codeOf(pass),
        idempotencyKey,
        clientTs: kit.clock.now(),
        actionId: 'check_in',
      });
    const idempotencyKey = key();
    expect(await (await send(idempotencyKey)).json()).toMatchObject({ kind: 'ok' });
    // An abandoned claim: the key would reopen it were its credential still current.
    const stale = kit.clock.now() - 3_600_000;
    await run(kit.env.DB, "UPDATE scans SET state='pending', at=? WHERE pass_id=?", [
      stale,
      pass.id,
    ]);
    await retire(pass, other);
    const replay = await send(idempotencyKey);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ kind: 'refused', reason: 'not_found' });
    expect(
      await first(kit.env.DB, 'SELECT state, at FROM scans WHERE pass_id=?', [pass.id]),
    ).toEqual({ state: 'pending', at: stale });
  });
});
