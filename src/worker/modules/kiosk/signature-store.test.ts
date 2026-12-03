import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { getSignature, putSignature, signatureAad, signatureKey } from './signature-store.ts';
import { PNG } from './signature-test-fixtures.ts';

const ctx = () => createJobContext(env as never, 'sig-store');
const base = { orgId: 'org-a', acceptanceId: 'acc-1' };

describe('signature store', () => {
  it('stores ciphertext only, under a key built from the org and acceptance', async () => {
    const cols = await putSignature(ctx(), { ...base, png: PNG });
    expect(cols.signatureKey).toBe(signatureKey('org-a', 'acc-1'));
    const raw = await env.BUCKET.get(cols.signatureKey);
    const bytes = new Uint8Array((await raw?.arrayBuffer()) ?? []);
    expect(bytes.slice(0, 8)).not.toEqual(PNG.slice(0, 8));
    const png = await getSignature(ctx(), { ...base, ...cols });
    expect(Array.from(png ?? [])).toEqual(Array.from(PNG));
    // The same bytes under another org's key path do not open: the AAD names the org, not just the path.
    await env.BUCKET.put(signatureKey('org-b', 'acc-1'), bytes);
    await expect(getSignature(ctx(), { ...base, orgId: 'org-b', ...cols })).rejects.toThrow();
  });

  it('refuses a non-PNG and a PNG over 64 KiB before writing', async () => {
    const big = new Uint8Array(65_537);
    big.set(PNG);
    await expect(
      putSignature(ctx(), {
        orgId: 'org-a',
        acceptanceId: 'bad-1',
        png: new Uint8Array([1, 2, 3]),
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      putSignature(ctx(), { orgId: 'org-a', acceptanceId: 'bad-2', png: big }),
    ).rejects.toThrow(RangeError);
    expect(await env.BUCKET.head(signatureKey('org-a', 'bad-1'))).toBeNull();
    expect(await env.BUCKET.head(signatureKey('org-a', 'bad-2'))).toBeNull();
  });

  it('refuses to serve a decrypted object that is not a PNG', async () => {
    const sealed = await encryptSecret(
      await loadKekRing(env as never),
      new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]),
      signatureAad('acc-x', 'org-a'),
    );
    await env.BUCKET.put(signatureKey('org-a', 'acc-x'), sealed.ciphertext);
    await expect(
      getSignature(ctx(), {
        orgId: 'org-a',
        acceptanceId: 'acc-x',
        gen: 1,
        kekVersion: sealed.kekVersion,
        wrappedDek: sealed.wrappedDek,
        iv: sealed.iv,
      }),
    ).rejects.toThrow(RangeError);
    expect(credentialAad('acc-x', 'org-a', 'agreement-signature')).toBe(
      signatureAad('acc-x', 'org-a'),
    );
  });
});
