import { credentialAad, decryptSecret, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { AppError } from '../../platform/errors.ts';
import { randomBytes } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteFileKey, getFileKey, insertFileKey } from './repo-file-keys.ts';

// Objects of an uploaded file in R2 are AES-GCM sealed under one data key per file. The key is an
// envelope in connection_file_keys, so a KEK rotation moves it (keys.rewrap), a compromise reseal
// replaces it (keys.reseal), and `npm run keys:retire` counts it; the R2 objects never need a rewrite.

const MAGIC = new Uint8Array([0x50, 0x42, 0x45, 0x32]); // PBE2
const IV_BYTES = 12;
const keyAad = (orgId: string, fileId: string) =>
  credentialAad(fileId, orgId, 'connection-file-key');
const partAad = (orgId: string, fileId: string, part: string) =>
  new TextEncoder().encode(`connection-file:${orgId}:${fileId}:${part}`);

/** An object that is not sealed, or does not open: a legacy plain upload or a swapped object. */
export class ConnectionFileUnreadableError extends AppError {
  constructor(cause?: unknown) {
    super(
      'CONNECTION_FILE_UNREADABLE',
      500,
      'An uploaded file could not be read. Upload it again.',
      {
        cause,
      },
    );
  }
}

/** The file's data key; `create` makes it on the first write. Null when there is none and none may be made. */
async function dataKey(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  usage: 'encrypt' | 'decrypt',
  create: boolean,
): Promise<CryptoKey | null> {
  const db = ctx.env.DB;
  const ring = await loadKekRing(ctx.env);
  let row = await getFileKey(db, fileId, orgId);
  if (!row && create) {
    const sealed = await encryptSecret(ring, randomBytes(32), keyAad(orgId, fileId));
    await insertFileKey(db, {
      fileId,
      orgId,
      kekVersion: sealed.kekVersion,
      iv: sealed.iv,
      wrappedDek: sealed.wrappedDek,
      ciphertext: sealed.ciphertext,
      now: ctx.clock.now(),
    });
    row = await getFileKey(db, fileId, orgId);
  }
  if (!row) return null;
  const raw = await decryptSecret(
    ring,
    {
      kekVersion: row.kek_version,
      iv: new Uint8Array(row.iv),
      wrappedDek: new Uint8Array(row.wrapped_dek),
      ciphertext: new Uint8Array(row.ciphertext),
    },
    keyAad(orgId, fileId),
  );
  return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, [usage]);
}

export async function sealFilePart(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  part: string,
  data: Uint8Array,
): Promise<Uint8Array> {
  const key = (await dataKey(ctx, orgId, fileId, 'encrypt', true)) as CryptoKey;
  const iv = randomBytes(IV_BYTES);
  const body = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: partAad(orgId, fileId, part) },
      key,
      data as BufferSource,
    ),
  );
  const out = new Uint8Array(MAGIC.length + IV_BYTES + body.length);
  out.set(MAGIC);
  out.set(iv, MAGIC.length);
  out.set(body, MAGIC.length + IV_BYTES);
  return out;
}

/** Opens a sealed object; a failure is logged and thrown as CONNECTION_FILE_UNREADABLE. */
export async function openFilePart(
  ctx: ServiceContext,
  orgId: string,
  fileId: string,
  part: string,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  try {
    if (bytes.length < MAGIC.length + IV_BYTES || MAGIC.some((b, i) => bytes[i] !== b))
      throw new Error('not sealed');
    const key = await dataKey(ctx, orgId, fileId, 'decrypt', false);
    if (!key) throw new Error('no data key');
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: bytes.slice(MAGIC.length, MAGIC.length + IV_BYTES) as BufferSource,
          additionalData: partAad(orgId, fileId, part),
        },
        key,
        bytes.slice(MAGIC.length + IV_BYTES) as BufferSource,
      ),
    );
  } catch (cause) {
    ctx.log.error('connection.file_unreadable', {
      code: 'CONNECTION_FILE_UNREADABLE',
      orgId,
      fileId,
      part: part.split(':')[0],
    });
    throw new ConnectionFileUnreadableError(cause);
  }
}

export const dropFileKey = (ctx: ServiceContext, orgId: string, fileId: string) =>
  deleteFileKey(ctx.env.DB, fileId, orgId);
