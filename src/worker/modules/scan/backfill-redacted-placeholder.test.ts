import { afterEach, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { first } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { SCAN_CODE_SENTINEL, scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { scanCredentialKeys } from './credential-input.ts';
import { backfillScanLookups } from './jobs.ts';
import { key, makeLegacyScanPass, setupScanKit } from './test-kit.ts';

afterEach(() => setAtRest());

// Own file: the shared test database must hold no other unkeyed pass.
it('keys a redacted pass by its code digest, so the placeholder presented finds nothing', async () => {
  const kit = await setupScanKit();
  const templateId = await kit.scanTemplate('Redacted backfill', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const template = await kit.registry.resolve(templateId);
  const pass = await makeLegacyScanPass(kit.fx, { orgId: kit.org.id, template });
  const code = 'REDACTEDBACKFILLCODEAAAAAA';
  setAtRest({ redact: true });
  const digest = await scanCodeDigest(code);
  await kit.env.DB.prepare(
    `UPDATE pass_versions SET pass_json = json_set(pass_json, '$.barcodes',
       json_array(json_object('format', 'PKBarcodeFormatQR', 'message', ?, 'messageEncoding', 'iso-8859-1')))
     WHERE pass_id = ?`,
  )
    .bind(SCAN_CODE_SENTINEL, pass.id)
    .run();
  await kit.env.DB.prepare(
    'UPDATE passes SET scan_code = ?, barcode_hash = NULL, lookup_hash = NULL WHERE id = ?',
  )
    .bind(digest, pass.id)
    .run();

  await backfillScanLookups(jobCtxOf(kit));

  const row = await first<{ barcode_hash: string | null }>(
    kit.env.DB,
    'SELECT barcode_hash FROM passes WHERE id = ?',
    [pass.id],
  );
  expect(row?.barcode_hash).toBe(digest);
  expect(row?.barcode_hash).not.toBe(await sha256Hex(SCAN_CODE_SENTINEL));
  const byHash = (hash: string) =>
    first(kit.env.DB, 'SELECT id FROM passes WHERE barcode_hash = ? OR lookup_hash = ?', [
      hash,
      hash,
    ]);
  const presented = await scanCredentialKeys(kit.env, kit.org.id, 'live', SCAN_CODE_SENTINEL);
  expect(await byHash(presented.barcodeHash)).toBeNull();
  expect(await byHash(presented.lookupHash)).toBeNull();
  const real = await scanCredentialKeys(kit.env, kit.org.id, 'live', code);
  expect(await byHash(real.barcodeHash)).toEqual({ id: pass.id });

  const scanner = await kit.scanner({ templateIds: [templateId] });
  const res = await kit.post(scanner.headers, '/resolve', {
    idempotencyKey: key(),
    input: { code: SCAN_CODE_SENTINEL, method: 'camera' },
    clientTs: kit.clock.now(),
  });
  expect(await res.json()).toMatchObject({ kind: 'refused', reason: 'not_found' });
});

it('keys no hash for a barcode message that holds the placeholder, and refuses it at the door', async () => {
  const kit = await setupScanKit();
  const templateId = await kit.scanTemplate('Embedded backfill', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const template = await kit.registry.resolve(templateId);
  const pass = await makeLegacyScanPass(kit.fx, { orgId: kit.org.id, template });
  const embedded = `https://wallet.test/p/${SCAN_CODE_SENTINEL}`;
  await kit.env.DB.prepare(
    `UPDATE pass_versions SET pass_json = json_set(pass_json, '$.barcodes',
       json_array(json_object('format', 'PKBarcodeFormatQR', 'message', ?, 'messageEncoding', 'iso-8859-1')))
     WHERE pass_id = ?`,
  )
    .bind(embedded, pass.id)
    .run();
  await kit.env.DB.prepare('UPDATE passes SET barcode_hash = NULL, lookup_hash = NULL WHERE id = ?')
    .bind(pass.id)
    .run();

  await backfillScanLookups(jobCtxOf(kit));

  const row = await first<{ barcode_hash: string | null }>(
    kit.env.DB,
    'SELECT barcode_hash FROM passes WHERE id = ?',
    [pass.id],
  );
  expect(row?.barcode_hash).toBeNull();
  const scanner = await kit.scanner({ templateIds: [templateId] });
  const res = await kit.post(scanner.headers, '/resolve', {
    idempotencyKey: key(),
    input: { code: embedded, method: 'camera' },
    clientTs: kit.clock.now(),
  });
  expect(await res.json()).toMatchObject({ kind: 'refused', reason: 'not_found' });
});
