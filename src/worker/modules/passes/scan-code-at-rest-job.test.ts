import { afterEach, expect, it, vi } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { stagePendingCredentialTransfer } from '../../../../test/helpers/credential-transfer.ts';
import { stageLegacyScanCode } from '../../../../test/helpers/legacy-scan-code.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { BACKFILL_DONE } from '../scan/jobs.ts';
import { makeLegacyScanPass, setupScanKit } from '../scan/test-kit.ts';
import { ensureCredentialRefKeyset } from './credential-keyset.ts';
import { credentialTombstoneRef } from './credential-tombstones.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { AT_REST_DONE, convertScanCodesAtRest } from './scan-code-at-rest-job.ts';

afterEach(() => setAtRest());

// The test database outlives a test: codes stay unique across them.
let n = 0;
const nextCode = () => {
  n++;
  const letter = (i: number) => String.fromCharCode(65 + (i % 26));
  return `TESTCODEABCDEFGHIJKLMN${letter(n)}${letter(n >> 4)}${letter(n >> 8)}${letter(n >> 12)}`;
};
const OLD_CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

async function setup() {
  const kit = await setupScanKit();
  const templateId = await kit.scanTemplate('At rest', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const template = await kit.registry.resolve(templateId);
  // The settings rows outlive a test: start without them.
  await run(
    kit.env.DB,
    "DELETE FROM settings WHERE scope = 'system' AND key IN ('scan.backfillDone', 'passes.scanCodeAtRestDone')",
  );
  // Rows an earlier test left holding a plaintext code would keep the done flag from being set.
  await stageLegacyScanCode(
    kit.env.DB,
    'UPDATE passes SET scan_code = NULL WHERE length(scan_code) = 26',
  );
  // A pass as the plaintext writers left it: the code in the column, the barcode and a field.
  const make = async () => {
    kit.clock.advance(1);
    const pass = await makeLegacyScanPass(kit.fx, { orgId: kit.org.id, template });
    const code = nextCode();
    await stageLegacyScanCode(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [
      code,
      pass.id,
    ]);
    await run(
      kit.env.DB,
      `UPDATE pass_versions SET pass_json = json_set(pass_json, '$.barcodes',
         json_array(json_object('format', 'PKBarcodeFormatQR', 'message', ?, 'messageEncoding', 'iso-8859-1')),
         '$.description', ?) WHERE pass_id = ?`,
      [code, `Code ${code.toLowerCase()}`, pass.id],
    );
    return pass;
  };
  const ctx = createJobContext(kit.env, 'test', { clock: kit.clock });
  const convert = () => convertScanCodesAtRest(ctx);
  const flag = (key: string) =>
    first(kit.env.DB, "SELECT value FROM settings WHERE scope = 'system' AND key = ?", [key]);
  const setDone = (key: string) =>
    run(
      kit.env.DB,
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('system', ?, 'true', 1)",
      [key],
    );
  return { kit, make, ctx, flag, setDone, convert };
}

const codeOf = async (db: D1Database, id: string) =>
  (await first<{ scan_code: string | null }>(db, 'SELECT scan_code FROM passes WHERE id = ?', [id]))
    ?.scan_code;

it('moves a legacy row to its digest and seal and takes the code out of the stored JSON', async () => {
  const { kit, make, ctx, convert, flag, setDone } = await setup();
  const pass = await make();
  const code = (await codeOf(kit.env.DB, pass.id)) as string;
  expect(code).toMatch(/^[A-Z2-7]{26}$/);
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });
  const info = vi.spyOn(ctx.log, 'info');

  await convert();

  expect(await codeOf(kit.env.DB, pass.id)).toBe(await sha256Hex(code));
  const seal = await first(
    kit.env.DB,
    'SELECT 1 AS n FROM pass_scan_code_seals WHERE pass_id = ?',
    [pass.id],
  );
  expect(seal).not.toBeNull();
  const versions = await all<{ pass_json: string }>(
    kit.env.DB,
    'SELECT pass_json FROM pass_versions WHERE pass_id = ?',
    [pass.id],
  );
  for (const v of versions) {
    expect(v.pass_json).not.toContain(code);
    expect(v.pass_json.toLowerCase()).not.toContain(code.toLowerCase());
  }
  expect(versions.some((v) => v.pass_json.includes(SCAN_CODE_SENTINEL))).toBe(true);
  expect(info).toHaveBeenCalledWith('passes.scan_code_at_rest', {
    converted: 1,
    skipped: 0,
    remaining: 0,
  });
  expect(await flag(AT_REST_DONE)).toEqual({ value: 'true' });
});

it('is a no-op on a rerun', async () => {
  const { kit, make, ctx, convert, setDone } = await setup();
  const pass = await make();
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });
  await convert();
  const first1 = await all(kit.env.DB, 'SELECT * FROM passes WHERE id = ?', [pass.id]);
  const info = vi.spyOn(ctx.log, 'info');
  await convert();
  expect(await all(kit.env.DB, 'SELECT * FROM passes WHERE id = ?', [pass.id])).toEqual(first1);
  expect(info).not.toHaveBeenCalled();
});

it('rewrites an older version that carries a rotated-away code', async () => {
  const { kit, make, convert, setDone } = await setup();
  const pass = await make();
  const row = await first<{ org_id: string; mode: 'live' | 'test'; version: number }>(
    kit.env.DB,
    'SELECT org_id, mode, version FROM passes WHERE id = ?',
    [pass.id],
  );
  if (!row) throw new Error('no row');
  await run(
    kit.env.DB,
    `UPDATE pass_versions SET pass_json = json_set(pass_json, '$.barcodes',
       json_array(json_object('format', 'PKBarcodeFormatQR', 'message', ?, 'messageEncoding', 'iso-8859-1')))
     WHERE pass_id = ?`,
    [OLD_CODE, pass.id],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scan_code_rotations (pass_id, org_id, mode, old_code_hash, new_version, rotated_at, actor_type)
     VALUES (?, ?, ?, ?, ?, 1, 'system')`,
    [
      pass.id,
      row.org_id,
      row.mode,
      await credentialTombstoneRef(kit.env, row.org_id, row.mode, await sha256Hex(OLD_CODE)),
      row.version + 1,
    ],
  );
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });

  await convert();

  const versions = await all<{ pass_json: string }>(
    kit.env.DB,
    'SELECT pass_json FROM pass_versions WHERE pass_id = ?',
    [pass.id],
  );
  for (const v of versions) expect(v.pass_json).not.toContain(OLD_CODE);
});

it('removes captured mail that carries the code in any letter case', async () => {
  const { kit, make, convert, setDone } = await setup();
  const pass = await make();
  const other = await make();
  const code = (await codeOf(kit.env.DB, pass.id)) as string;
  const insert = (id: string, passId: string, html: string, text: string) =>
    run(
      kit.env.DB,
      `INSERT INTO captured_emails (id, org_id, pass_id, recipient, subject, html, text, created_at)
       VALUES (?, ?, ?, 'a@example.com', 's', ?, ?, 1)`,
      [id, kit.org.id, passId, html, text],
    );
  await insert('mail-upper', pass.id, `<p>${code}</p>`, 'x');
  await insert('mail-lower', pass.id, 'x', `code ${code.toLowerCase()}`);
  await insert('mail-clean', pass.id, '<p>hello</p>', 'hello');
  await insert('mail-other', other.id, `<p>${code}</p>`, 'x');
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });

  await convert();

  const ids = (
    await all<{ id: string }>(kit.env.DB, 'SELECT id FROM captured_emails ORDER BY id')
  ).map((r) => r.id);
  expect(ids).toEqual(['mail-clean', 'mail-other']);
});

it('converts a row whose columns are otherwise empty', async () => {
  const { kit, make, convert, flag, setDone } = await setup();
  const pass = await make();
  await run(
    kit.env.DB,
    'UPDATE passes SET barcode_hash = NULL, lookup_hash = NULL, pending_pass_json = NULL WHERE id = ?',
    [pass.id],
  );
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });
  await convert();
  expect(await codeOf(kit.env.DB, pass.id)).toMatch(/^[0-9a-f]{64}$/);
  expect(await flag(AT_REST_DONE)).toEqual({ value: 'true' });
});

it('skips a pending transfer and leaves the done flag unset', async () => {
  const { kit, make, convert, flag, setDone } = await setup();
  const pass = await make();
  await ensureCredentialRefKeyset(kit.env.DB, kit.env);
  const waiting = await make();
  const code = (await codeOf(kit.env.DB, waiting.id)) as string;
  await stagePendingCredentialTransfer(kit.env.DB, waiting.id, {
    id: 'transfer-1',
    token: 'token-1',
    now: 1,
  });
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });

  await convert();

  expect(await codeOf(kit.env.DB, pass.id)).toMatch(/^[0-9a-f]{64}$/);
  expect(await codeOf(kit.env.DB, waiting.id)).toBe(code);
  expect(await flag(AT_REST_DONE)).toBeNull();
});

it('waits for the key backfill before it sets the done flag', async () => {
  const { kit, make, ctx, convert, flag, setDone } = await setup();
  await make();
  await run(kit.env.DB, "DELETE FROM settings WHERE scope = 'system' AND key = ?", [BACKFILL_DONE]);
  setAtRest({ redact: true });
  const warn = vi.spyOn(ctx.log, 'warn');

  await convert();

  expect(warn).toHaveBeenCalledWith(
    'passes.scan_code_at_rest_backfill_pending',
    expect.objectContaining({ code: 'SCAN_CODE_AT_REST_BACKFILL_PENDING' }),
  );
  expect(await flag(AT_REST_DONE)).toBeNull();
  await setDone(BACKFILL_DONE);
  await convert();
  expect(await flag(AT_REST_DONE)).toEqual({ value: 'true' });
});

it('treats a column that already holds 64 hex as converted', async () => {
  const { kit, make, convert, flag, setDone } = await setup();
  const pass = await make();
  const digest = await sha256Hex('anything');
  await run(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [digest, pass.id]);
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });
  await convert();
  expect(await codeOf(kit.env.DB, pass.id)).toBe(digest);
  expect(await flag(AT_REST_DONE)).toEqual({ value: 'true' });
});

it('does nothing while redaction is off', async () => {
  const { kit, make, convert, flag, setDone } = await setup();
  const pass = await make();
  const code = await codeOf(kit.env.DB, pass.id);
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: false });
  await convert();
  expect(await codeOf(kit.env.DB, pass.id)).toBe(code);
  expect(await flag(AT_REST_DONE)).toBeNull();
});

it('skips a pass that fails to move, logs it by id and converts the rest', async () => {
  const { kit, make, ctx, convert, flag, setDone } = await setup();
  const before = await make();
  const poisoned = await make();
  const after = await make();
  await run(
    kit.env.DB,
    `CREATE TRIGGER test_poison_pass BEFORE UPDATE ON passes WHEN OLD.id = '${poisoned.id}'
     BEGIN SELECT RAISE(ABORT, 'poisoned'); END`,
  );
  await setDone(BACKFILL_DONE);
  setAtRest({ redact: true });
  const warn = vi.spyOn(ctx.log, 'error');
  const info = vi.spyOn(ctx.log, 'info');
  try {
    await convert();
  } finally {
    await run(kit.env.DB, 'DROP TRIGGER test_poison_pass');
  }

  expect(await codeOf(kit.env.DB, before.id)).toMatch(/^[0-9a-f]{64}$/);
  expect(await codeOf(kit.env.DB, after.id)).toMatch(/^[0-9a-f]{64}$/);
  expect(await codeOf(kit.env.DB, poisoned.id)).toMatch(/^[A-Z2-7]{26}$/);
  expect(warn).toHaveBeenCalledWith(
    'passes.scan_code_at_rest_failed',
    expect.objectContaining({ passId: poisoned.id, code: expect.any(String) }),
  );
  expect(info).toHaveBeenCalledWith(
    'passes.scan_code_at_rest',
    expect.objectContaining({ converted: 2, skipped: 1, remaining: 1 }),
  );
  expect(await flag(AT_REST_DONE)).toBeNull();
});

it('lets a publish write leave a legacy row alone and still refuses a changed plaintext value', async () => {
  const { kit, make } = await setup();
  const pass = await make();
  const code = (await codeOf(kit.env.DB, pass.id)) as string;
  await run(kit.env.DB, 'UPDATE passes SET scan_code = COALESCE(scan_code, ?) WHERE id = ?', [
    'OTHERCODEABCDEFGHIJKLMNOP',
    pass.id,
  ]);
  expect(await codeOf(kit.env.DB, pass.id)).toBe(code);
  await expect(
    run(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [
      'OTHERCODEABCDEFGHIJKLMNOP',
      pass.id,
    ]),
  ).rejects.toThrow();
  expect(await codeOf(kit.env.DB, pass.id)).toBe(code);
});
