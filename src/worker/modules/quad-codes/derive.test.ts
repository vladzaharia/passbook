import { describe, expect, it } from 'vitest';
import { envA } from '../../../../test/helpers/credential-keyset.ts';
import { normaliseQuadCode } from '../../../shared/quad-code.ts';
import { quadOf, quadRefOf, quadRefsOf } from './derive.ts';

const key = {
  source: 'pass' as const,
  orgId: 'org-1',
  mode: 'live' as const,
  fullKey: 'PBR1SAAAAAAAAAA',
  gen: 0,
  salt: 0,
};

describe('QuadCode derivation', () => {
  it('derives 8 characters of the alphabet, the same every time', async () => {
    const q = await quadOf(envA, key);
    expect(normaliseQuadCode(q)).toBe(q);
    expect(await quadOf(envA, key)).toBe(q);
  });

  it('moves with the source, org, mode, key, generation and salt', async () => {
    const base = await quadOf(envA, key);
    const others = await Promise.all(
      [
        { ...key, source: 'print' as const },
        { ...key, orgId: 'org-2' },
        { ...key, mode: 'test' as const },
        { ...key, fullKey: `${key.fullKey}x` },
        { ...key, gen: 1 },
        { ...key, salt: 1 },
      ].map((k) => quadOf(envA, k)),
    );
    for (const other of others) expect(other).not.toBe(base);
  });

  it('references a code per org and mode, as 32 hex', async () => {
    const q = await quadOf(envA, key);
    const ref = await quadRefOf(envA, 'org-1', 'live', q);
    expect(ref).toMatch(/^[0-9a-f]{32}$/);
    expect(await quadRefOf(envA, 'org-2', 'live', q)).not.toBe(ref);
    expect(await quadRefOf(envA, 'org-1', 'test', q)).not.toBe(ref);
    expect(await quadRefsOf(envA, 'org-1', 'live', q)).toEqual([ref]);
  });
});
