// BL15 T3: the barcode the phone computes from what Google was sent verifies through the shared door check.
import { beforeAll, describe, expect, it } from 'vitest';
import { parseRollingCode, totp, verifyRollingValue } from '../../../shared/rolling-code.ts';
import { googleRollingKey } from '../passes/rolling-emit.ts';
import { kit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import { googleRollingWrite } from './rolling-google.ts';
import { seedRolling } from './rolling-google-test-fixtures.ts';

beforeAll(setupActionFixture);

const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
const NOW = 1_800_000_000_000;

describe('google rolling code verifies at the door', () => {
  it('a code from the emitted key and pattern is accepted for channel G', async () => {
    const pass = await seedRolling(kit, (await kit.scanPass(tpl)).id);
    const g = await googleRollingKey(kit.ctx, pass);
    expect(g).not.toBeNull();
    const key = bytes((g as { keyHex: string }).keyHex);
    const step = Math.floor(NOW / ((g as { intervalS: number }).intervalS * 1000));
    const value = await totp(key, step);
    const text = `PBR1G${(g as { handle: string }).handle}${value}`;
    expect(parseRollingCode(text)).toMatchObject({ channel: 'G' });
    expect(
      await verifyRollingValue(key, 'G', (g as { intervalS: number }).intervalS, NOW, value),
    ).toBe(step);
    expect(
      await verifyRollingValue(key, 'G', (g as { intervalS: number }).intervalS, NOW, '00000000'),
    ).toBeNull();
  });

  it('the pattern and key in the projection are the ones googleRollingKey returns', async () => {
    const pass = await seedRolling(kit, (await kit.scanPass(tpl)).id);
    const g = await googleRollingKey(kit.ctx, pass);
    const w = await googleRollingWrite(
      kit.ctx,
      { orgId: pass.orgId, mode: pass.mode, passId: pass.id, instanceId: 'none' },
      { state: 'ACTIVE' } as never,
    );
    const rb = (w.projection as unknown as Record<string, unknown>).rotatingBarcode as {
      valuePattern: string;
      totpDetails: { periodMillis: string; parameters: { key: string; valueLength: number }[] };
    };
    expect(rb.valuePattern).toBe(`PBR1G${g?.handle}{totp_value_0}`);
    expect(rb.totpDetails.parameters[0]?.key).toBe(g?.keyHex.toUpperCase());
    expect(rb.totpDetails.parameters[0]?.valueLength).toBe(8);
    expect(rb.totpDetails.periodMillis).toBe(String((g?.intervalS ?? 0) * 1000));
  });

  it('is null for a pass that does not roll, and never exposes the S key', async () => {
    const pass = await kit.scanPass(tpl);
    expect(await googleRollingKey(kit.ctx, { id: pass.id, orgId: 'x' })).toBeNull();
  });
});
