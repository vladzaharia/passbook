import { beforeAll, describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { fromBase64Url, toBase64Url } from '../../platform/ids.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { kit } from './act-test-fixtures.ts';
import { scannerActor } from './actor.ts';
import { setupActionFixture } from './help-raise-test-fixtures.ts';
import { liveAttachment } from './live.ts';
import { openLiveAttachment, sealLiveAttachment } from './live-attachment.ts';
import { getScanner } from './repo-device.ts';
import { proofedScanActor } from './test-kit.ts';

beforeAll(setupActionFixture);

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Re-seal a token's plaintext with one more key, as another release's Worker would have. */
async function withExtraKey(token: string, extra: Record<string, unknown>): Promise<string> {
  const outer = JSON.parse(decoder.decode(fromBase64Url(token.slice(3))));
  const ring = await loadKekRing(kit.env);
  const aad = JSON.stringify(['scan-live-attachment.v1', outer.scannerId, outer.binding]);
  const plain = await decryptSecret(
    ring,
    {
      kekVersion: outer.kekVersion,
      iv: fromBase64Url(outer.iv),
      wrappedDek: fromBase64Url(outer.wrappedDek),
      ciphertext: fromBase64Url(outer.ciphertext),
    },
    aad,
  );
  const inner = { ...JSON.parse(decoder.decode(plain)), ...extra };
  const sealed = await encryptSecret(ring, encoder.encode(JSON.stringify(inner)), aad);
  return `v1.${toBase64Url(
    encoder.encode(
      JSON.stringify({
        scannerId: outer.scannerId,
        binding: outer.binding,
        kekVersion: sealed.kekVersion,
        iv: toBase64Url(sealed.iv),
        wrappedDek: toBase64Url(sealed.wrappedDek),
        ciphertext: toBase64Url(sealed.ciphertext),
      }),
    ),
  )}`;
}

describe('live attachment read', () => {
  it('drops a key it does not know, so a socket from another release still opens', async () => {
    await ensureCredentialRefKeyset(kit.env.DB, kit.env);
    const source = await kit.scanner({ templateIds: [] });
    const row = await getScanner(kit.env.DB, source.id);
    if (!row) throw new Error('Missing scanner.');
    const actor = scannerActor(kit.ctx, row, row.mode, 'cookie', { event: null, templateIds: [] });
    const attachment = liveAttachment(kit.ctx, await proofedScanActor(kit.ctx, actor), 'device');
    const token = await sealLiveAttachment(kit.env, attachment);
    const same = await openLiveAttachment(kit.env, token);
    expect(same?.scannerId).toBe(attachment.scannerId);
    const newer = await openLiveAttachment(
      kit.env,
      await withExtraKey(token, { somethingNewer: { a: 1 } }),
    );
    expect(newer?.scannerId).toBe(attachment.scannerId);
    expect(newer).not.toHaveProperty('somethingNewer');
    // A key it knows with a value it cannot read still fails closed.
    expect(await openLiveAttachment(kit.env, await withExtraKey(token, { level: 99 }))).toBeNull();
  });
});
