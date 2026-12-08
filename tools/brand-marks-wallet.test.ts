import { describe, expect, it } from 'vitest';
import { WALLET_MARK_NODES } from '../src/generated/brand-marks/wallet-nodes.ts';
import { absolutePath, walletNodes } from './brand-marks-wallet.ts';

describe('wallet mark nodes', () => {
  it('rewrites relative m, l, h and v as absolute', () => {
    expect(absolutePath('m1 2l3 4h1v1z')).toBe('M1 2L4 6H5V7Z');
    expect(absolutePath('M19 17h.01')).toBe('M19 17H19.01');
    expect(absolutePath('m1 1 2 2')).toBe('M1 1L3 3');
  });

  it('returns the pen to the subpath start on close', () => {
    expect(absolutePath('M2 3l4 0 0 4zm1 1l1 1')).toBe('M2 3L6 3L6 7ZM3 4L4 5');
    expect(absolutePath('M2 3h4v4zl1 1')).toBe('M2 3H6V7ZL3 4');
  });

  it('refuses commands the compositor cannot flatten', () => {
    expect(() => absolutePath('M0 0C1 1 2 2 3 3')).toThrow(/M L H V A Z/);
    expect(() => absolutePath('M0 0a1 1 0 0 1 2 2')).toThrow(/M L H V A Z/);
  });

  it('needs a 24 unit view box and paths only', () => {
    expect(() => walletNodes('<svg viewBox="0 0 32 32"><path d="M0 0"/></svg>', 'x')).toThrow(/24/);
    expect(() => walletNodes('<svg viewBox="0 0 24 24"><circle r="1"/></svg>', 'x')).toThrow(
      /paths only/,
    );
  });

  it('ships the TrueTag in absolute M L H V A Z only', () => {
    const paths = JSON.stringify(WALLET_MARK_NODES.truetag).match(/"d":"([^"]*)"/g) ?? [];
    expect(paths.length).toBeGreaterThan(0);
    for (const d of paths) expect(d.slice(5, -1)).toMatch(/^[MLHVAZ0-9 .-]+$/);
  });
});
