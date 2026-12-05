import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { rosterHash } from '../../../shared/rolling-code.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { Pass } from '../passes/repo-map.ts';
import { printCodeOf, printCodeRef } from '../prints/codes.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { type ResolveKit, resolveKit } from './badge-resolve-test-fixtures.ts';
import { batch, batchOf, item, LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';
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
  it('publishes the refusal to screens without the pass id', async () => {
    const { tpl, headers } = await door();
    await kit.scanner({ deviceRole: 'monitor' });
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const delivered: unknown[] = [];
    const originalHub = kit.env.SCAN_HUB;
    Object.assign(kit.env, {
      SCAN_HUB: {
        getByName: () => ({
          publish: async (event: unknown) => {
            delivered.push(event);
            return true;
          },
        }),
      },
    });
    try {
      expect(await out(await act(headers, codeOf(pass)))).toMatchObject({
        reason: 'rolling_static',
      });
      await vi.waitFor(() => expect(delivered.length).toBeGreaterThan(0), { timeout: 5000 });
      expect(JSON.stringify(delivered)).not.toContain(pass.id);
    } finally {
      Object.assign(kit.env, { SCAN_HUB: originalHub });
    }
  });

  it('refuses the static scan code', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const o = await out(await act(headers, codeOf(pass)));
    expect(o).toMatchObject({ kind: 'refused', reason: 'rolling_static' });
    expect(
      await first(kit.env.DB, 'SELECT pass_id, outcome, reason FROM scans WHERE id = ?', [
        o.scanId,
      ]),
    ).toEqual({ pass_id: pass.id, outcome: 'refused', reason: 'rolling_static' });
  });

  it('shows a void ahead of the old code', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    await run(kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    const o = await out(await act(headers, codeOf(pass)));
    expect(o).toMatchObject({ kind: 'refused', reason: 'voided' });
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
    const printed = await addPrint(kit, pass);
    const plain = await kit.scanPass(tpl);
    const hashes = (await rosterOf(headers)).entries.map((e) => e.h);
    expect(hashes).toContain(await rosterHash(rolling.handle));
    expect(hashes).toContain((await sha256Hex(plain.scanCode ?? '')).slice(0, 32));
    expect(hashes).not.toContain((await sha256Hex(pass.scanCode ?? '')).slice(0, 32));
    const printHash = await first<{ roster_hash: string }>(
      kit.env.DB,
      'SELECT roster_hash FROM pass_prints WHERE pass_id = ?',
      [pass.id],
    );
    expect(printed).not.toBe('');
    expect(hashes).toContain(printHash?.roster_hash);
  });

  it('a delta tells the device to drop the static hash of a pass that turned rolling', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    const before = await rosterOf(headers);
    const staticHash = (await sha256Hex(pass.scanCode ?? '')).slice(0, 32);
    expect(before.entries.map((e) => e.h)).toContain(staticHash);
    await seedRolling(kit, pass);
    // The seed row is stamped at 1, so a delta from 0 sees the pass turn rolling.
    const since = 0;
    const delta = (await (await kit.get(headers, `/roster?since=${since}`)).json()) as {
      entries: { h: string; status: string }[];
    };
    expect(delta.entries.find((e) => e.h === staticHash)).toMatchObject({ status: 'voided' });
  });

  it('refuses a queued static read of a pass that turned rolling after the roster', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    const roster = await rosterOf(headers);
    await seedRolling(kit, pass);
    const [only] = (
      await batchOf(await batch(headers, [item(pass.scanCode ?? '', { door: 'listed' })], roster))
    ).items;
    expect(only?.outcome).toMatchObject({ kind: 'refused', reason: 'rolling_static' });
    expect(only?.conflict).toBe(true);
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
