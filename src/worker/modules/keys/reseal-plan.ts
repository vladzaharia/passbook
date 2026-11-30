import {
  decryptSecret,
  type Envelope,
  encryptSecret,
  type KekRing,
} from '../../platform/crypto.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';
import type { Reseal, ResealRaw } from './repo-reseal.ts';
import type { CaptureReseal, RawCapture } from './repo-rewrap-captures.ts';
import { captureAad, type Raw } from './rewrap-tables.ts';

const bytes = (value: ArrayBuffer | number[]): Uint8Array =>
  value instanceof ArrayBuffer ? new Uint8Array(value) : Uint8Array.from(value);

/** One row of a page, in key order: its replacement, or null when it does not open. */
export interface Step<W> {
  pk: string;
  write: W | null;
}

/**
 * Opens each row with the AAD its writer used and seals the plaintext again under a fresh DEK and the
 * current KEK, with the same AAD. A row that does not open (wrong AAD, damaged, retired KEK) gets no write.
 */
export async function planReseal(
  ring: KekRing,
  aad: (row: Raw) => string,
  rows: readonly ResealRaw[],
): Promise<Step<Reseal>[]> {
  const steps: Step<Reseal>[] = [];
  for (const row of rows) {
    const from: Envelope = {
      kekVersion: row.kek_version,
      iv: bytes(row.iv),
      wrappedDek: bytes(row.wrapped_dek),
      ciphertext: bytes(row.ciphertext),
    };
    const sealed = await reseal(ring, from, aad(row));
    steps.push({
      pk: row.pk,
      write: sealed && {
        pk: row.pk,
        from: {
          kek: from.kekVersion,
          iv: from.iv,
          wrapped: from.wrappedDek,
          ciphertext: from.ciphertext,
        },
        to: {
          kek: sealed.kekVersion,
          iv: sealed.iv,
          wrapped: sealed.wrappedDek,
          ciphertext: sealed.ciphertext,
        },
      },
    });
  }
  return steps;
}

/** The envelope sealed again, or null when it does not open: the caller counts and logs the row. */
async function reseal(ring: KekRing, from: Envelope, aad: string): Promise<Envelope | null> {
  let plaintext: Uint8Array;
  try {
    plaintext = await decryptSecret(ring, from, aad);
  } catch {
    return null;
  }
  return encryptSecret(ring, plaintext, aad);
}

const PREFIX = 'enc1:';

/** A sealed body (`enc1:<kek>.<iv>.<wrapped DEK>.<ciphertext>`, sandbox/captured-body.ts) sealed again. */
async function resealBody(ring: KekRing, body: string | null, aad: string): Promise<string | null> {
  if (body === null || !body.startsWith(PREFIX)) return body;
  const [kek = '', iv = '', wrapped = '', cipher = ''] = body.slice(PREFIX.length).split('.');
  const sealed = await reseal(
    ring,
    {
      kekVersion: Number(kek),
      iv: fromBase64(iv),
      wrappedDek: fromBase64(wrapped),
      ciphertext: fromBase64(cipher),
    },
    aad,
  );
  if (sealed === null) throw new UnreadableBody();
  const parts = [sealed.iv, sealed.wrappedDek, sealed.ciphertext].map(toBase64);
  return `${PREFIX}${sealed.kekVersion}.${parts.join('.')}`;
}

class UnreadableBody extends Error {}

export async function planResealCaptures(
  ring: KekRing,
  rows: readonly RawCapture[],
): Promise<Step<CaptureReseal>[]> {
  const steps: Step<CaptureReseal>[] = [];
  for (const row of rows) {
    const aad = captureAad(row.pk, row.org_id);
    try {
      const html = await resealBody(ring, row.html, aad);
      const text = await resealBody(ring, row.text, aad);
      steps.push({
        pk: row.pk,
        write: {
          pk: row.pk,
          html: { from: row.html, to: html },
          text: { from: row.text, to: text },
        },
      });
    } catch (error) {
      // Only a body that does not open is skipped; anything else (a bug) stops the run and is logged there.
      if (!(error instanceof UnreadableBody)) throw error;
      steps.push({ pk: row.pk, write: null });
    }
  }
  return steps;
}
