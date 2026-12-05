import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/index.ts';
import { revealScanCode, sealScanCode } from './scan-code-seal.ts';

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

describe('scan code seal', async () => {
  const env = await makeEnv();

  it('opens to the sealed code', async () => {
    const seal = await sealScanCode(env, CODE, 'p1', 'o1');
    expect(await revealScanCode(env, { id: 'p1', orgId: 'o1', scanCode: null }, seal)).toBe(CODE);
  });

  it('does not open for another pass or org', async () => {
    const seal = await sealScanCode(env, CODE, 'p1', 'o1');
    await expect(
      revealScanCode(env, { id: 'p2', orgId: 'o1', scanCode: null }, seal),
    ).rejects.toThrow();
    await expect(
      revealScanCode(env, { id: 'p1', orgId: 'o2', scanCode: null }, seal),
    ).rejects.toThrow();
  });

  it('falls back to the column while the switch is off and there is no seal', async () => {
    expect(await revealScanCode(env, { id: 'p1', orgId: 'o1', scanCode: CODE }, null)).toBe(CODE);
  });
});
