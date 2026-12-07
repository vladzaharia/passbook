import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import type { Pass } from '../passes/repo-map.ts';
import { printCodeOf, printCodeRef } from '../prints/codes.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { barcodeHashOfCode, cleanCode } from './codes.ts';
import { LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';

beforeAll(async () => {
  await setupActionFixture();
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'print.enabled', 'true', 'test', 1)",
  );
  clearSettingsCache(kit.env.DB);
});
afterEach(() => kit.clock.set(TEST_NOW));

async function door() {
  const tpl = await ticketTemplate();
  const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
  return { tpl, headers: scanner.headers };
}

/** A pass whose barcode is an outside member number, not its scan code. */
async function barcodePass(tpl: string): Promise<{ pass: Pass; code: string }> {
  const pass = await kit.scanPass(tpl);
  const code = `MEMBER-${pass.id.slice(0, 8)}`;
  await run(kit.env.DB, 'UPDATE passes SET barcode_hash=?,revision=revision+1 WHERE id=?', [
    await barcodeHashOfCode(cleanCode(code)),
    pass.id,
  ]);
  return { pass, code };
}

describe('a pass static code on a LiveCode pass, in every carrier', () => {
  it('refuses a barcode-matched read', async () => {
    const { tpl, headers } = await door();
    const { pass, code } = await barcodePass(tpl);
    await seedRolling(kit, pass);
    expect(await out(await act(headers, { code, method: 'camera' }))).toMatchObject({
      kind: 'refused',
      reason: 'rolling_static',
    });
  });

  it('admits the same barcode read on a pass without LiveCode', async () => {
    const { tpl, headers } = await door();
    const { code } = await barcodePass(tpl);
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('ok');
  });

  it('leaves a print code to the accepted-kinds check', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const id = kit.fx.ids.id();
    const printed = await printCodeOf(kit.env, {
      id,
      passId: pass.id,
      orgId: pass.orgId,
      mode: pass.mode,
    });
    await run(
      kit.env.DB,
      `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'active', 'test', 1)`,
      [
        id,
        pass.id,
        pass.orgId,
        pass.mode,
        await printCodeRef(kit.env, pass.orgId, pass.mode, printed),
        id.replace(/-/g, '').slice(0, 32),
      ],
    );
    await run(
      kit.env.DB,
      `INSERT INTO pass_channels (pass_id, org_id, mode, template_id, channel, override, set_by, set_at) VALUES (?, ?, ?, ?, 'paper', 'on', 'test', 1)`,
      [pass.id, pass.orgId, pass.mode, pass.templateId],
    );
    expect((await out(await act(headers, { code: printed, method: 'camera' }))).reason).not.toBe(
      'rolling_static',
    );
  });
});
