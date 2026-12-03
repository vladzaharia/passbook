import { decryptSecret, encryptSecret, type KekRing } from '../../platform/crypto.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { signatureAad, signatureKey } from '../kiosk/signature-store.ts';
import { resealSignatureRow, type SignatureMove } from './repo-reseal.ts';
import { type Step, unreadable } from './reseal-plan.ts';

// Reseal of the signatures (docs/runbooks/kek-compromise.md): the ciphertext is an R2 object, the key data is
// in the acceptance row. Each is opened, sealed again under a fresh data key into the next generation's object,
// the row is moved to it by compare-and-set, and the object that was read is deleted. A lost compare-and-set
// deletes the new object instead, so the original stays intact and readable.

const bytes = (v: unknown): Uint8Array =>
  v instanceof Uint8Array
    ? v
    : v instanceof ArrayBuffer
      ? new Uint8Array(v)
      : Uint8Array.from(v as number[]);

interface SignatureRaw {
  pk: string;
  org_id: string;
  signature_gen: number;
  kek_version: number;
  wrapped_dek: unknown;
  iv: unknown;
}

/** A signature ready to move: the row's move and the new object's ciphertext. */
export interface SignatureReseal extends SignatureMove {
  orgId: string;
  ciphertext: Uint8Array;
}

/** The live signatures with key data after `after`, in key order. */
export function selectSignatures(
  db: D1Database,
  after: string | null,
  limit: number,
): Promise<SignatureRaw[]> {
  return all<SignatureRaw>(
    db,
    `SELECT id AS pk, org_id, signature_gen, kek_version, wrapped_dek, iv FROM scan_agreement_acceptances
      WHERE id > ? AND kek_version IS NOT NULL AND signature_key IS NOT NULL AND signature_deleted_at IS NULL
      ORDER BY id LIMIT ?`,
    [after ?? '', limit],
  );
}

/** Opens each signature and seals it again; one whose object is gone or does not open gets no write. */
export async function planSignatureReseal(
  ctx: ServiceContext,
  ring: KekRing,
  rows: readonly SignatureRaw[],
): Promise<Step<SignatureReseal>[]> {
  const steps: Step<SignatureReseal>[] = [];
  for (const row of rows) {
    const object = await ctx.env.BUCKET.get(signatureKey(row.org_id, row.pk, row.signature_gen));
    if (!object) {
      steps.push({ pk: row.pk, write: null });
      continue;
    }
    const iv = bytes(row.iv);
    const wrapped = bytes(row.wrapped_dek);
    const aad = signatureAad(row.pk, row.org_id);
    let png: Uint8Array;
    try {
      png = await decryptSecret(
        ring,
        {
          kekVersion: row.kek_version,
          iv,
          wrappedDek: wrapped,
          ciphertext: new Uint8Array(await object.arrayBuffer()),
        },
        aad,
      );
    } catch (error) {
      if (!unreadable(error)) throw error;
      steps.push({ pk: row.pk, write: null });
      continue;
    }
    const sealed = await encryptSecret(ring, png, aad);
    steps.push({
      pk: row.pk,
      write: {
        pk: row.pk,
        orgId: row.org_id,
        gen: row.signature_gen,
        from: { kek: row.kek_version, iv, wrapped },
        to: { kek: sealed.kekVersion, iv: sealed.iv, wrapped: sealed.wrappedDek },
        ciphertext: sealed.ciphertext,
      },
    });
  }
  return steps;
}

/** Moves each signature to its next generation; returns the ones whose row moved, the rest changed since they were read. */
export async function resealSignatures(
  ctx: ServiceContext,
  writes: readonly SignatureReseal[],
): Promise<Set<string>> {
  const won = new Set<string>();
  for (const w of writes) {
    const next = signatureKey(w.orgId, w.pk, w.gen + 1);
    await ctx.env.BUCKET.put(next, w.ciphertext);
    let moved = false;
    try {
      moved = await resealSignatureRow(ctx.env.DB, w);
    } catch (error) {
      await ctx.env.BUCKET.delete(next);
      throw error;
    }
    if (!moved) {
      await ctx.env.BUCKET.delete(next);
      continue;
    }
    won.add(w.pk);
    try {
      await ctx.env.BUCKET.delete(signatureKey(w.orgId, w.pk, w.gen));
    } catch {
      // The row names the new object; the old one has no row and the orphan sweep removes it.
      ctx.log.warn('keys.reseal', { code: 'KEK_RESEAL_SIGNATURE_LEFT', orgId: w.orgId });
    }
  }
  return won;
}
