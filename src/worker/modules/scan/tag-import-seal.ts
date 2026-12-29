import type { RecordSnapshot } from '../../../shared/contracts/credential-offline.ts';
import { TagEvidenceSchema } from '../../../shared/contracts/scan-batch-item.ts';
import {
  ECDH_TAG,
  rosterKind,
  sealKind,
  tagAad,
  tagSealKey,
} from '../../../shared/credential-tag-seal.ts';
import { CLIENT_TS_MAX_AGE_MS } from '../../../shared/scan-offline.ts';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { fromBase64Url, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { changed, invalid, requireAdministrator } from '../credential-offline/record-keys.ts';
import type { Administrator } from '../credential-offline/repo-record-trust.ts';
import { envelopeOf } from '../nfc/keyset-seal.ts';
import type { ScanActor } from './actor.ts';
import { captureKey, installSeal, rosterSealGrant, sealSlots } from './repo-tag-import.ts';

async function makeSeal(
  ctx: ServiceContext,
  admin: Administrator,
  kid: number,
  validUntil: number,
  purpose: 'seal' | 'roster',
) {
  requireAdministrator(admin, admin.orgId);
  if (
    !Number.isInteger(kid) ||
    kid < 0 ||
    kid > 255 ||
    !Number.isSafeInteger(validUntil) ||
    validUntil <= ctx.clock.now()
  )
    throw invalid();
  const id = ctx.ids.id();
  const pair =
    purpose === 'roster'
      ? await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
          'sign',
          'verify',
        ])
      : await crypto.subtle.generateKey(ECDH_TAG, true, ['deriveBits']);
  if (!('publicKey' in pair)) throw invalid();
  const point = await crypto.subtle.exportKey('raw', pair.publicKey);
  if (!(point instanceof ArrayBuffer)) throw invalid();
  const material = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const envelope = await encryptSecret(
    await loadKekRing(ctx.env),
    JSON.stringify(material),
    credentialAad(id, admin.orgId, purpose === 'roster' ? rosterKind(kid) : sealKind(kid)),
  );
  const publicKey = toBase64Url(new Uint8Array(point));
  return { id, kid, publicKey, envelope, validUntil, purpose };
}

/** Internal provisioning only. The caller receives the public key, never the private key. */
export async function provisionTagSeal(
  ctx: ServiceContext,
  admin: Administrator,
  kid: number,
  validUntil: number,
  purpose: 'seal' | 'roster' = 'seal',
) {
  const key = await makeSeal(ctx, admin, kid, validUntil, purpose);
  await installSeal(ctx, admin, key);
  return { kid, publicKey: key.publicKey };
}

export async function prepareRosterSeals(
  ctx: ServiceContext,
  admin: Administrator,
  snapshot: RecordSnapshot,
) {
  requireAdministrator(admin, snapshot.scope.orgId);
  const { expiresAt } = snapshot;
  const slots = await sealSlots(ctx.env.DB, admin.orgId, ctx.clock.now(), expiresAt);
  // Keep old recipients for queued evidence. Never reuse a kid, even after expiration or revocation.
  const used = new Set(slots.map((slot) => slot.kid));
  const validUntil = Math.max(expiresAt, Math.min(...snapshot.keys.map((key) => key.validUntil)));
  const missing = [];
  for (const purpose of ['roster', 'seal'] as const) {
    if (slots.some((slot) => slot.purpose === purpose && slot.usable)) continue;
    let kid = 0;
    while (used.has(kid)) kid++;
    if (kid > 255) throw changed();
    used.add(kid);
    missing.push(makeSeal(ctx, admin, kid, validUntil, purpose));
  }
  return rosterSealGrant(ctx, admin, await Promise.all(missing), expiresAt);
}

// A retired recipient can recover the journal position of a recent capture, never verify it.
// A revoked recipient must not be opened, even for that limited purpose.
export async function readTagCapture(
  ctx: ServiceContext,
  actor: ScanActor,
  idempotencyKey: string,
  clientTs: number,
  sealed: string,
) {
  if (
    actor.mode !== 'test' ||
    sealed.length % 4 === 1 ||
    sealed.length > 4096 ||
    !/^[A-Za-z0-9_-]+$/.test(sealed)
  )
    return null;
  const input = fromBase64Url(sealed);
  const kid = input[1];
  if (
    input.length < 96 ||
    input[0] !== 1 ||
    kid === undefined ||
    input[2] !== 4 ||
    toBase64Url(input) !== sealed
  )
    return null;
  const row = await captureKey(ctx.env.DB, actor.orgId, kid, clientTs);
  if (!row) return null;
  const now = ctx.clock.now();
  if (row.valid_until <= now && (clientTs > now || now - clientTs > CLIENT_TS_MAX_AGE_MS))
    return null;
  const raw = await decryptSecretText(
    await loadKekRing(ctx.env),
    envelopeOf(row),
    credentialAad(row.id, actor.orgId, sealKind(kid)),
  );
  const priv = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(raw) as JsonWebKey,
    ECDH_TAG,
    false,
    ['deriveBits'],
  );
  const to = {
    orgId: actor.orgId,
    mode: actor.mode,
    scannerId: actor.actor.id,
    idempotencyKey,
    kid,
  };
  try {
    const pub = await crypto.subtle.importKey(
      'raw',
      input.slice(2, 67) as BufferSource,
      ECDH_TAG,
      false,
      [],
    );
    const key = await tagSealKey(priv, pub, to, 'decrypt');
    const body = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: input.slice(67, 79) as BufferSource,
        additionalData: tagAad(to),
      },
      key,
      input.slice(79) as BufferSource,
    );
    const parsed = TagEvidenceSchema.safeParse(
      JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(body)),
    );
    return parsed.success ? { evidence: parsed.data, validUntil: row.valid_until, kid } : null;
  } catch (error) {
    if (error instanceof DOMException || error instanceof SyntaxError || error instanceof TypeError)
      return null;
    throw error;
  }
}
