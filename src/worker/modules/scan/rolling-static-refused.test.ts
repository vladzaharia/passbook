import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { rosterHash } from '../../../shared/rolling-code.ts';
import { run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { Pass } from '../passes/repo-map.ts';
import { printCodeOf, printCodeRef } from '../prints/codes.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { type ResolveKit, resolveKit } from './badge-resolve-test-fixtures.ts';
import { LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { codeOf } from './test-kit.ts';

let bk: ResolveKit;
beforeAll(async () => {
  await setupActionFixture();
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'print.enabled', 'true', 'test', 1)",
  );
  clearSettingsCache(kit.env.DB);
  bk = await resolveKit();
});
afterEach(() => kit.clock.set(TEST_NOW));

async function door() {
  const tpl = await ticketTemplate();
  const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
  return { tpl, headers: scanner.headers };
}

async function addPrint(k: typeof kit, pass: Pass): Promise<string> {
  const id = k.fx.ids.id();
  const code = await printCodeOf(k.env, {
    id,
    passId: pass.id,
    orgId: pass.orgId,
    mode: pass.mode,
  });
  const hash = await printCodeRef(k.env, pass.orgId, pass.mode, code);
  await run(
    k.env.DB,
    `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 'active', 'test', 1)`,
    [id, pass.id, pass.orgId, pass.mode, hash, id.replace(/-/g, '').slice(0, 32)],
  );
  await run(
    k.env.DB,
    `INSERT INTO pass_channels (pass_id, org_id, mode, template_id, channel, override, set_by, set_at) VALUES (?, ?, ?, ?, 'paper', 'on', 'test', 1)`,
    [pass.id, pass.orgId, pass.mode, pass.templateId],
  );
  return code;
}

describe('the door with rolling codes on', () => {
  it('refuses the static scan code', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const o = await out(await act(headers, codeOf(pass)));
    expect(o).toMatchObject({ kind: 'refused', reason: 'rolling_static' });
  });

  it('passes the print code and the rolling code', async () => {
    const { tpl, headers } = await door();
    const a = await kit.scanPass(tpl);
    await seedRolling(kit, a);
    const printed = await addPrint(kit, a);
    const po = await out(await act(headers, { code: printed, method: 'camera' }));
    expect(po.kind).toBe('ok');
    const b = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, b);
    const code = await rolling.code('G');
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('ok');
  });

  it('passes the static code of a pass without rolling codes', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    expect((await out(await act(headers, codeOf(pass)))).kind).toBe('ok');
  });

  it('keeps no static hash for a rolling pass in the roster, but its handle and print', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass);
    await addPrint(kit, pass);
    const plain = await kit.scanPass(tpl);
    const hashes = (await rosterOf(headers)).entries.map((e) => e.h);
    expect(hashes).toContain(await rosterHash(rolling.handle));
    expect(hashes).toContain((await sha256Hex(plain.scanCode ?? '')).slice(0, 32));
    expect(hashes).not.toContain((await sha256Hex(pass.scanCode ?? '')).slice(0, 32));
  });
});

describe('badge sign-in with rolling codes on', () => {
  it('refuses a rolling badge static code and accepts the rolling one', async () => {
    const { pass } = await bk.linked();
    const seeded = await seedRolling(bk.kit, pass);
    expect(await bk.resolve(codeOf(pass))).toEqual({
      ok: false,
      code: 'BADGE_NOT_ACCEPTED',
      cause: 'rolling_static',
    });
    expect(await bk.resolve({ code: await seeded.code('G'), method: 'camera' })).toMatchObject({
      ok: true,
      factor: 'rolling',
    });
  });
});
