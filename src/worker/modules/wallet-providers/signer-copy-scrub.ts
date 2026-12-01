import { z } from 'zod';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { SourceVersionRow } from './repo-account-source.ts';
import { resealSignerVersion, signerVersionsWithCopy } from './repo-signer-copies.ts';

const PAGE = 50;
/** A resealed version holds `{issuerId}` alone (issuerId ≤ 255 characters); a key copy is several times larger. */
const RESEALED_MAX = 512;
const Payload = z.object({
  version: z.literal(1),
  provider: z.literal('google'),
  credentials: z.object({ issuerId: z.string().min(1).max(255) }).passthrough(),
});

const u8 = (b: SourceVersionRow['iv']) =>
  b instanceof Uint8Array ? b : new Uint8Array((b ?? []) as ArrayBuffer | number[]);

/** Reseals one signer-referenced version as its issuer id alone, under the same id and AAD. */
async function scrubVersion(
  ctx: ServiceContext,
  ring: Awaited<ReturnType<typeof loadKekRing>>,
  row: SourceVersionRow,
): Promise<boolean> {
  const aad = credentialAad(
    row.version_id,
    row.credential_org_id,
    `wallet-credential:${row.credential_id}:${row.scope}:${row.mode}:${row.provider}`,
  );
  const text = await decryptSecretText(
    ring,
    {
      kekVersion: row.kek_version,
      iv: u8(row.iv),
      wrappedDek: u8(row.wrapped_dek),
      ciphertext: u8(row.ciphertext),
    },
    aad,
  );
  const decoded = Payload.parse(JSON.parse(text));
  if (!('privateKeyPem' in decoded.credentials)) return false;
  const stored = {
    version: 1,
    provider: 'google',
    credentials: { issuerId: decoded.credentials.issuerId },
  };
  return resealSignerVersion(ctx, row, await encryptSecret(ring, JSON.stringify(stored), aad));
}

/**
 * Drops every key copy a signer-referenced version still holds, of one credential or all, current and older
 * versions alike. A version that fails is logged and skipped, so one bad row never leaves the rest in place.
 */
export async function scrubSignerCopies(
  ctx: ServiceContext,
  credentialId: string | null = null,
): Promise<number> {
  let after = '';
  let cleared = 0;
  let ring: Awaited<ReturnType<typeof loadKekRing>> | undefined;
  for (;;) {
    const page = await signerVersionsWithCopy(ctx.env.DB, after, PAGE, credentialId);
    for (const row of page) {
      // Already resealed: nothing left to decrypt.
      if (u8(row.ciphertext).length < RESEALED_MAX) continue;
      try {
        ring ??= await loadKekRing(ctx.env);
        if (await scrubVersion(ctx, ring, row)) cleared++;
      } catch (error) {
        ctx.log.error('wallet.signer_copy_clear_failed', {
          orgId: row.credential_org_id,
          code: error instanceof AppError ? error.code : 'WALLET_SIGNER_COPY_CLEAR_FAILED',
        });
      }
    }
    const last = page.at(-1);
    if (!last) return cleared;
    after = last.version_id;
  }
}
