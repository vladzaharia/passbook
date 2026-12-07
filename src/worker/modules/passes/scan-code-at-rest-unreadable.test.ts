import { afterEach, expect, it, vi } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { stageLegacyScanCode } from '../../../../test/helpers/legacy-scan-code.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { BACKFILL_DONE } from '../scan/jobs.ts';
import { makeLegacyScanPass, setupScanKit } from '../scan/test-kit.ts';
import { AT_REST_DONE, convertScanCodesAtRest } from './scan-code-at-rest-job.ts';

afterEach(() => setAtRest());

const codeOf = async (db: D1Database, id: string) =>
  (await first<{ scan_code: string | null }>(db, 'SELECT scan_code FROM passes WHERE id = ?', [id]))
    ?.scan_code;

it('logs a pass whose code or stored JSON cannot be read by id and org, counts it as skipped and converts the rest', async () => {
  const kit = await setupScanKit();
  const templateId = await kit.scanTemplate('Unreadable', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const template = await kit.registry.resolve(templateId);
  await run(
    kit.env.DB,
    "DELETE FROM settings WHERE scope = 'system' AND key IN ('scan.backfillDone', 'passes.scanCodeAtRestDone')",
  );
  await stageLegacyScanCode(
    kit.env.DB,
    'UPDATE passes SET scan_code = NULL WHERE length(scan_code) = 26',
  );
  const make = async (code: string) => {
    kit.clock.advance(1);
    const pass = await makeLegacyScanPass(kit.fx, { orgId: kit.org.id, template });
    await stageLegacyScanCode(kit.env.DB, 'UPDATE passes SET scan_code = ? WHERE id = ?', [
      code,
      pass.id,
    ]);
    return pass;
  };
  const good = await make('UNREADABLEGOODCODEAAAAAAAB');
  const badCode = await make('UNREADABLE!!CODEAAAAAAAAAA');
  const badJson = await make('UNREADABLEBADJSONAAAAAAAAC');
  await run(kit.env.DB, "UPDATE pass_versions SET pass_json = 'not json' WHERE pass_id = ?", [
    badJson.id,
  ]);
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('system', ?, 'true', 1)",
    [BACKFILL_DONE],
  );
  setAtRest({ redact: true });
  const ctx = createJobContext(kit.env, 'test', { clock: kit.clock });
  const error = vi.spyOn(ctx.log, 'error');
  const info = vi.spyOn(ctx.log, 'info');

  await convertScanCodesAtRest(ctx);

  expect(await codeOf(kit.env.DB, good.id)).toMatch(/^[0-9a-f]{64}$/);
  expect(await codeOf(kit.env.DB, badCode.id)).toBe('UNREADABLE!!CODEAAAAAAAAAA');
  expect(await codeOf(kit.env.DB, badJson.id)).toBe('UNREADABLEBADJSONAAAAAAAAC');
  for (const bad of [badCode, badJson])
    expect(error).toHaveBeenCalledWith('passes.scan_code_at_rest_failed', {
      code: 'SCAN_CODE_AT_REST_UNREADABLE',
      orgId: kit.org.id,
      passId: bad.id,
    });
  expect(info).toHaveBeenCalledWith(
    'passes.scan_code_at_rest',
    expect.objectContaining({ converted: 1, skipped: 2, remaining: 2 }),
  );
  expect(
    await first(kit.env.DB, "SELECT value FROM settings WHERE scope = 'system' AND key = ?", [
      AT_REST_DONE,
    ]),
  ).toBeNull();
});
