// BL15 T1 canary: the shape Google accepts for a rotating barcode, and that key material never reaches a log.
import { beforeAll, describe, expect, it } from 'vitest';
import { redact } from '../../../shared/redact.ts';
import { googleRollingKey } from '../passes/rolling-emit.ts';
import { kit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import { googleRollingWrite } from './rolling-google.ts';
import { seedRolling } from './rolling-google-test-fixtures.ts';

beforeAll(setupActionFixture);

describe('google rotating barcode canary', () => {
  it('carries exactly the fields of Google RotatingBarcode and no static barcode', async () => {
    const pass = await seedRolling(kit, (await kit.scanPass(tpl)).id);
    const w = await googleRollingWrite(
      kit.ctx,
      { orgId: pass.orgId, mode: pass.mode, passId: pass.id, instanceId: 'none' },
      { state: 'ACTIVE', barcode: { type: 'QR_CODE', value: 'x' } } as never,
    );
    const p = w.projection as unknown as Record<string, Record<string, unknown>>;
    expect(p.barcode).toBeUndefined();
    const rb = p.rotatingBarcode as Record<string, unknown>;
    expect(Object.keys(rb).sort()).toEqual(
      ['alternateText', 'renderEncoding', 'totpDetails', 'type', 'valuePattern'].sort(),
    );
    expect(rb.type).toBe('QR_CODE');
    expect(rb.valuePattern).toMatch(/^PBR1G[0-9A-Za-z]+\{totp_value_0\}$/);
    const t = rb.totpDetails as {
      periodMillis: unknown;
      algorithm: string;
      parameters: { key: string; valueLength: number }[];
    };
    expect(Object.keys(t).sort()).toEqual(['algorithm', 'parameters', 'periodMillis']);
    expect(t.algorithm).toBe('TOTP_SHA1');
    expect(t.parameters).toHaveLength(1);
    expect(t.parameters[0]?.key).toMatch(/^[0-9A-F]{40}$/);
    expect(t.parameters[0]?.valueLength).toBe(8);
  });

  it('keeps key material out of logs and redacts its field names', async () => {
    const pass = await seedRolling(kit, (await kit.scanPass(tpl)).id);
    const g = await googleRollingKey(kit.ctx, pass);
    const calls: unknown[] = [];
    const log = (...a: unknown[]) => calls.push(a);
    const ctx = { ...kit.ctx, log: { info: log, warn: log, error: log, debug: log } };
    await googleRollingWrite(
      ctx as never,
      { orgId: pass.orgId, mode: pass.mode, passId: pass.id, instanceId: 'none' },
      { state: 'ACTIVE' } as never,
    );
    expect(calls.length).toBeGreaterThan(0);
    const dump = JSON.stringify(calls);
    const keyHex = g?.keyHex ?? '';
    expect(keyHex).toHaveLength(40);
    expect(dump).not.toContain(keyHex);
    expect(dump).not.toContain(keyHex.toUpperCase());
    expect(dump).not.toContain(g?.handle ?? 'none');
    const red = JSON.stringify(redact({ keyHex: 'a', totpDetails: { x: 1 }, valuePattern: 'p' }));
    expect(red).not.toContain('"a"');
    expect(red).not.toContain('"p"');
  });
});
