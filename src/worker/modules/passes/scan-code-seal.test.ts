import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/index.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { revealScanCode, sealScanCode } from './scan-code-seal.ts';

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

describe('scan code seal', async () => {
  const env = await makeEnv();

  const digest = sha256Hex(CODE);

  it('opens to the sealed code when the column holds its digest', async () => {
    const seal = await sealScanCode(env, CODE, 'p1', 'o1');
    expect(
      await revealScanCode(env, { id: 'p1', orgId: 'o1', scanCodeDigest: await digest }, seal),
    ).toBe(CODE);
  });

  it('opens to the sealed code when the column holds the code', async () => {
    const seal = await sealScanCode(env, CODE, 'p1', 'o1');
    expect(await revealScanCode(env, { id: 'p1', orgId: 'o1', scanCodeDigest: CODE }, seal)).toBe(
      CODE,
    );
  });

  it('fails closed for another pass or org', async () => {
    const seal = await sealScanCode(env, CODE, 'p1', 'o1');
    const column = await digest;
    await expect(
      revealScanCode(env, { id: 'p2', orgId: 'o1', scanCodeDigest: column }, seal),
    ).rejects.toMatchObject({ code: 'SCAN_CODE_SEAL_MISSING', status: 503 });
    await expect(
      revealScanCode(env, { id: 'p1', orgId: 'o2', scanCodeDigest: column }, seal),
    ).rejects.toMatchObject({ code: 'SCAN_CODE_SEAL_MISSING' });
  });

  it('fails closed when the seal does not match the column', async () => {
    const seal = await sealScanCode(env, CODE, 'p1', 'o1');
    const other = await sha256Hex('ZYXWVUTSRQPONMLKJIHGFEDCBA');
    await expect(
      revealScanCode(env, { id: 'p1', orgId: 'o1', scanCodeDigest: other }, seal),
    ).rejects.toMatchObject({ code: 'SCAN_CODE_SEAL_MISSING' });
    await expect(
      revealScanCode(
        env,
        { id: 'p1', orgId: 'o1', scanCodeDigest: 'ZYXWVUTSRQPONMLKJIHGFEDCBA' },
        seal,
      ),
    ).rejects.toMatchObject({ code: 'SCAN_CODE_SEAL_MISSING' });
  });

  it('fails closed for a digest column with no seal', async () => {
    await expect(
      revealScanCode(env, { id: 'p1', orgId: 'o1', scanCodeDigest: await digest }, null),
    ).rejects.toMatchObject({ code: 'SCAN_CODE_SEAL_MISSING', status: 503 });
  });

  it('reads the column when it holds the code and there is no seal', async () => {
    expect(await revealScanCode(env, { id: 'p1', orgId: 'o1', scanCodeDigest: CODE }, null)).toBe(
      CODE,
    );
    expect(
      await revealScanCode(env, { id: 'p1', orgId: 'o1', scanCodeDigest: null }, null),
    ).toBeNull();
  });
});
