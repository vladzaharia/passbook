import { describe, expect, it, vi } from 'vitest';

const pending: Array<(kid: string) => void> = [];

vi.mock('../offline/seal.ts', () => ({
  openSealer: (session: { offlineSeal?: { kid: string } }) =>
    session.offlineSeal === undefined
      ? Promise.resolve(null)
      : new Promise((resolve) => {
          pending.push(() =>
            resolve({ seal: async () => ({ kid: session.offlineSeal?.kid ?? '' }) }),
          );
        }),
}));

const { createLiveSealer } = await import('./live-sealer.ts');
const withSeal = (kid: string) => ({ offlineSeal: { kid, spki: 's' } }) as never;

describe('live sealer refresh order', () => {
  it('refuses a read while a refresh is pending, and the later refresh wins out of order', async () => {
    const first = createLiveSealer(withSeal('kid-1'));
    pending.shift()?.('');
    const sealer = await first;
    const a = sealer.refresh(withSeal('kid-2'));
    const b = sealer.refresh(withSeal('kid-3'));
    await expect(sealer.seal('X', 'a|b')).rejects.toThrow();
    pending[1]?.('');
    await b;
    pending[0]?.('');
    await a;
    expect((await sealer.seal('X', 'a|b')).kid).toBe('kid-3');
  });
});
