import { describe, expect, it } from 'vitest';
import vector from '../../../shared/scan-offline-seal-vector.json';
import { toB64 } from '../offline/seal.ts';
import { createLiveSealer } from './live-sealer.ts';

const withSeal = (kid: string, spki: string) => ({ offlineSeal: { kid, spki } }) as never;
const bare = {} as never;

async function freshSpki(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  return toB64(await crypto.subtle.exportKey('spki', (pair as CryptoKeyPair).publicKey));
}

describe('live sealer', () => {
  it('refuses to seal with no key, then seals once the session gains one', async () => {
    const sealer = await createLiveSealer(bare);
    await expect(sealer.seal('X', 'a|b')).rejects.toThrow();
    await sealer.refresh(withSeal(vector.kid, vector.spki));
    expect((await sealer.seal('X', 'a|b')).kid).toBe(vector.kid);
  });

  it('seals to the new key id after a rotation', async () => {
    const sealer = await createLiveSealer(withSeal(vector.kid, vector.spki));
    expect((await sealer.seal('X', 'a|b')).kid).toBe(vector.kid);
    await sealer.refresh(withSeal('kid-2', await freshSpki()));
    expect((await sealer.seal('X', 'a|b')).kid).toBe('kid-2');
  });

  it('keeps the same sealer while the key id is unchanged', async () => {
    const sealer = await createLiveSealer(withSeal(vector.kid, vector.spki));
    const a = await sealer.seal('X', 'a|b');
    await sealer.refresh(withSeal(vector.kid, vector.spki));
    const b = await sealer.seal('X', 'a|b');
    expect(b.epk).toBe(a.epk);
  });
});
