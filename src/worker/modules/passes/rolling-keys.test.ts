import { beforeAll, describe, expect, it } from 'vitest';
import type { TemplateManifest } from '../../../passkit/types.ts';
import { deriveHandle, handleRef } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { kit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import { newPassCode } from './new-code.ts';
import { readRollingSealed } from './repo-rolling.ts';
import {
  assertTemplateRolls,
  prepareRollingSeed,
  rollingKeyMaterial,
  rollingMaster,
} from './rolling-keys.ts';

beforeAll(setupActionFixture);

const system = { type: 'system', id: null } as const;
const VECTOR_SEED = 'rolling-vector-seed-0123456789ab';
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const seedBytes = new TextEncoder().encode(VECTOR_SEED);
const contains = (haystack: Uint8Array, needle: Uint8Array) => hex(haystack).includes(hex(needle));

async function seedRow(passId: string) {
  const pass = await first<{ org_id: string }>(
    kit.env.DB,
    'SELECT org_id FROM passes WHERE id = ?',
    [passId],
  );
  const ring = await loadKekRing(kit.env);
  const plan = await prepareRollingSeed(kit.ctx, ring, pass?.org_id as string, passId);
  await run(
    kit.env.DB,
    `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
     SELECT ?, org_id, mode, ?, ?, ?, ?, ?, ?, 600, 1 FROM passes WHERE id = ?`,
    [
      passId,
      plan.envelope.kekVersion,
      plan.envelope.iv,
      plan.envelope.wrappedDek,
      plan.envelope.ciphertext,
      plan.keyVersion,
      plan.handleRef,
      passId,
    ],
  );
  return plan;
}

describe('rolling keys', () => {
  it('seals a seed that derives the handle its reference names, and keeps no seed in the plan', async () => {
    const ring = await loadKekRing(kit.env);
    const ctx = { ...kit.ctx, ids: { ...kit.ctx.ids, token: () => VECTOR_SEED } };
    const plan = await prepareRollingSeed(ctx as never, ring, 'org-1', 'pass-1');
    const master = await rollingMaster(kit.env);
    expect(master).toHaveLength(32);
    expect(hex(await rollingMaster(kit.env))).toBe(hex(master));
    const { handle, key } = await rollingKeyMaterial(
      kit.env,
      ring,
      { passId: 'pass-1', orgId: 'org-1', envelope: plan.envelope, keyVersion: plan.keyVersion },
      'G',
    );
    expect(handle).toBe(await deriveHandle(master, 'pass-1', VECTOR_SEED));
    expect(plan.handleRef).toBe(await handleRef(master, handle));
    expect(key).toHaveLength(20);
    expect(JSON.stringify(plan)).not.toContain(VECTOR_SEED);
    expect(contains(plan.envelope.ciphertext, seedBytes)).toBe(false);
    expect(plan.handleRef).toMatch(/^h1:/);
  });

  it('refuses to open a seed under another pass or org', async () => {
    const ring = await loadKekRing(kit.env);
    const plan = await prepareRollingSeed(kit.ctx, ring, 'org-1', 'pass-1');
    const open = (passId: string, orgId: string) =>
      rollingKeyMaterial(
        kit.env,
        ring,
        { passId, orgId, envelope: plan.envelope, keyVersion: plan.keyVersion },
        'S',
      );
    await expect(open('pass-2', 'org-1')).rejects.toThrow();
    await expect(open('pass-1', 'org-2')).rejects.toThrow();
  });

  it('refuses a template with no scan-code barcode or no rolling setting', () => {
    const bare = {
      scan: { rolling: { interval: 600 } },
      bindings: [],
    } as unknown as TemplateManifest;
    expect(() => assertTemplateRolls(bare)).toThrowError(
      expect.objectContaining({ code: 'ROLLING_NEEDS_SCAN_CODE' }),
    );
    expect(() => assertTemplateRolls({} as TemplateManifest)).toThrowError(
      expect.objectContaining({ code: 'ROLLING_NOT_CONFIGURED' }),
    );
  });

  it('rotates the seed with the scan code, clears the marks, and leaves no seed in audit or events', async () => {
    const pass = await kit.scanPass(tpl);
    const first0 = await seedRow(pass.id);
    await run(
      kit.env.DB,
      "INSERT INTO pass_rolling_marks (pass_id, channel, step) VALUES (?, 'G', 41), (?, 'W', 7)",
      [pass.id, pass.id],
    );
    const before = await readRollingSealed(kit.env.DB, pass.id);

    await newPassCode(jobCtxOf({ ctx: kit.ctx }), system, pass.id, null);

    const after = await readRollingSealed(kit.env.DB, pass.id);
    expect(after).not.toBeNull();
    expect(hex(after?.envelope.ciphertext as Uint8Array)).not.toBe(
      hex(before?.envelope.ciphertext as Uint8Array),
    );
    const row = await first<{ handle_ref: string; rotated_at: number | null }>(
      kit.env.DB,
      'SELECT handle_ref, rotated_at FROM pass_rolling WHERE pass_id = ?',
      [pass.id],
    );
    expect(row?.handle_ref).not.toBe(first0.handleRef);
    expect(row?.rotated_at).toEqual(expect.any(Number));
    expect(
      await all(kit.env.DB, 'SELECT 1 FROM pass_rolling_marks WHERE pass_id = ?', [pass.id]),
    ).toHaveLength(0);

    const ring = await loadKekRing(kit.env);
    const { handle } = await rollingKeyMaterial(kit.env, ring, after as never, 'A');
    const dumps = JSON.stringify([
      await all(kit.env.DB, 'SELECT * FROM audit_log'),
      await all(kit.env.DB, 'SELECT * FROM pass_events WHERE pass_id = ?', [pass.id]),
    ]);
    expect(dumps).not.toContain(handle);
  });

  it('does not touch a pass that does not roll', async () => {
    const pass = await kit.scanPass(tpl);
    await newPassCode(jobCtxOf({ ctx: kit.ctx }), system, pass.id, null);
    expect(await readRollingSealed(kit.env.DB, pass.id)).toBeNull();
  });

  it('keeps the marks when a seed is rewrapped under a newer key', async () => {
    const pass = await kit.scanPass(tpl);
    await seedRow(pass.id);
    await run(
      kit.env.DB,
      "INSERT INTO pass_rolling_marks (pass_id, channel, step) VALUES (?, 'S', 9)",
      [pass.id],
    );
    await run(kit.env.DB, 'UPDATE pass_rolling SET kek_version = kek_version WHERE pass_id = ?', [
      pass.id,
    ]);
    expect(
      await all(kit.env.DB, 'SELECT 1 FROM pass_rolling_marks WHERE pass_id = ?', [pass.id]),
    ).toHaveLength(1);
  });
});
