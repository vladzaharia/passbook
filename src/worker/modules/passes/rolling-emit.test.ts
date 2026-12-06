import { beforeAll, describe, expect, it } from 'vitest';
import { parseRollingCode, stepFor, totp } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { all, first } from '../../platform/db.ts';
import { createLogger } from '../../platform/log.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { readRollingForEmit } from './repo-rolling-emit.ts';
import {
  googleRollingKey,
  mintRolling,
  rollingEmit,
  scanCodeBarcodeIndexes,
  withRollingCode,
} from './rolling-emit.ts';
import { rollingKeyMaterial } from './rolling-keys.ts';
import { rotateRollingNow } from './rolling-rotate.ts';
import { startRolling } from './rolling-test-fixtures.ts';
import { currentFile } from './timed-variant.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});

describe('rolling emit', () => {
  it('mints nothing for a pass that does not roll', async () => {
    const pass = await kit.pass();
    expect(await mintRolling(kit.ctx, pass, 'A')).toBeNull();
    expect(await googleRollingKey(kit.ctx, pass)).toBeNull();
  });

  it('mints the Apple code for the step at fetch', async () => {
    const pass = await kit.pass();
    await startRolling(kit, pass);
    const m = await mintRolling(kit.ctx, pass, 'A');
    const parsed = parseRollingCode(m?.value ?? '');
    expect(parsed?.channel).toBe('A');
    expect(m?.periodS).toBe(1800);
    expect(m?.step).toBe(stepFor(kit.ctx.clock.now(), 1800));
    const row = await readRollingForEmit(kit.env.DB, pass.orgId, pass.id);
    if (!row) throw new Error('no row');
    const { key } = await rollingKeyMaterial(kit.env, await loadKekRing(kit.env), row, 'A');
    expect(parsed?.value).toBe(await totp(key, m?.step ?? 0));
    kit.clock.advance(1_800_000);
    const next = await rollingEmit(kit.ctx, pass);
    expect(next?.step).toBe((m?.step ?? 0) + 1);
    expect(next?.code).not.toBe(m?.value);
  });

  it('swaps only the scan code in pass.json and refuses a pass without it', () => {
    const json: Record<string, unknown> = {
      barcodes: [{ message: 'SCAN1' }, { message: 'OTHER' }],
      barcode: { message: 'SCAN1' },
    };
    expect(scanCodeBarcodeIndexes(json, 'SCAN1')).toEqual([0, -1]);
    withRollingCode(json, { code: 'ROLL', step: 1, startedAt: 0, scanCode: 'SCAN1' });
    expect(JSON.stringify(json)).not.toContain('SCAN1');
    expect(JSON.stringify(json)).toContain('OTHER');
    expect(() =>
      withRollingCode({ barcodes: [] }, { code: 'R', step: 1, startedAt: 0, scanCode: 'X' }),
    ).toThrow('rolling code');
  });

  it('refuses a pass that still carries the static code elsewhere', () => {
    const json: Record<string, unknown> = {
      barcodes: [{ message: 'SCAN1' }],
      backFields: [{ key: 'c', value: 'https://x.test/SCAN1' }],
    };
    expect(() =>
      withRollingCode(json, { code: 'ROLL', step: 1, startedAt: 0, scanCode: 'SCAN1' }),
    ).toThrow('rolling code');
  });

  it('leaves a removed pass with no barcode as it is, and refuses one that keeps the code', () => {
    const emit = { code: 'ROLL', step: 1, startedAt: 0, scanCode: 'SCAN1' };
    const removed: Record<string, unknown> = { voided: true, serialNumber: 's' };
    withRollingCode(removed, emit);
    expect(removed).toEqual({ voided: true, serialNumber: 's' });
    expect(() =>
      withRollingCode({ voided: true, backFields: [{ key: 'c', value: 'SCAN1' }] }, emit),
    ).toThrow('rolling code');
    expect(() => withRollingCode({ serialNumber: 's' }, emit)).toThrow('rolling code');
  });

  it('still splices the code into a voided pass', async () => {
    const pass = await kit.pass();
    await startRolling(kit, pass);
    await kit.env.DB.prepare("UPDATE passes SET status = 'voided' WHERE id = ?")
      .bind(pass.id)
      .run();
    const voided = { ...pass, status: 'voided' as const };
    expect((await currentFile(kit.ctx, voided)).variant).toBeDefined();
  });

  it('gives a stopped pass neither a rolling code nor the LiveCode fields', async () => {
    const pass = await kit.pass();
    await startRolling(kit, pass);
    expect(await rollingEmit(kit.ctx, pass)).not.toBeNull();
    await kit.env.DB.prepare('DELETE FROM pass_rolling WHERE pass_id = ?').bind(pass.id).run();
    expect(await rollingEmit(kit.ctx, pass)).toBeNull();
    expect((await currentFile(kit.ctx, pass)).variant).toBeUndefined();
  });

  it('hands out the Google key only, in hex', async () => {
    const pass = await kit.pass();
    await startRolling(kit, pass);
    const g = await googleRollingKey(kit.ctx, pass);
    expect(g?.keyHex).toMatch(/^[0-9a-f]{40,}$/);
    expect(g?.handle).toMatch(/^[A-Z2-7]{26}$/);
  });
});

describe('rotateRollingNow', () => {
  it('swaps the seed, bumps the version and wakes Apple in one step', async () => {
    const pass = await kit.pass();
    await kit.device(pass, `dev-rot-${pass.id}`, 'e'.repeat(64));
    await startRolling(kit, pass);
    const before = await mintRolling(kit.ctx, pass, 'A');
    const v0 = (
      await first<{ version: number }>(kit.env.DB, 'SELECT version FROM passes WHERE id = ?', [
        pass.id,
      ])
    )?.version;
    await kit.env.DB.prepare(
      'UPDATE pass_rolling_state SET next_push_at = 99, last_step = 5 WHERE pass_id = ?',
    )
      .bind(pass.id)
      .run();
    expect(await rotateRollingNow(kit.ctx, pass, 'test')).toBe(true);
    const after = await mintRolling(kit.ctx, pass, 'A');
    expect(after?.value).not.toBe(before?.value);
    const v1 = (
      await first<{ version: number }>(kit.env.DB, 'SELECT version FROM passes WHERE id = ?', [
        pass.id,
      ])
    )?.version;
    expect(v1).toBe((v0 ?? 0) + 1);
    const st = await first<{ next_push_at: number }>(
      kit.env.DB,
      "SELECT next_push_at FROM pass_rolling_state WHERE pass_id = ? AND channel = 'A'",
      [pass.id],
    );
    expect(st?.next_push_at).toBe(0);
    const reg = await first<{ seen_step: number }>(
      kit.env.DB,
      'SELECT seen_step FROM registrations WHERE pass_id = ?',
      [pass.id],
    );
    expect(reg?.seen_step).toBe(-1);
  });

  it('does nothing for a pass that does not roll', async () => {
    const pass = await kit.pass();
    expect(await rotateRollingNow(kit.ctx, pass, 'test')).toBe(false);
  });
});

describe('seed canary (F7)', () => {
  it('no log line or event carries the seed, handle or key', async () => {
    const pass = await kit.pass();
    await startRolling(kit, pass);
    const lines: string[] = [];
    const ctx = {
      ...kit.ctx,
      log: createLogger({}, { level: 'debug', sink: (l) => void lines.push(l) }),
    };
    const g = await googleRollingKey(ctx, pass);
    const m = await mintRolling(ctx, pass, 'A');
    await rotateRollingNow(ctx, pass, 'canary');
    const secrets = [g?.handle, g?.keyHex, m?.value.slice(5, 31)].filter((s): s is string => !!s);
    const rows = await all<{ detail: string }>(
      kit.env.DB,
      `SELECT detail FROM audit_log WHERE detail IS NOT NULL
       UNION ALL SELECT data FROM pass_events WHERE pass_id = ?`,
      [pass.id],
    );
    const text = JSON.stringify(rows) + lines.join('\n');
    for (const s of secrets) expect(text).not.toContain(s);
  });
});
