import { decryptSecret, encryptSecret, type KekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { signatureAad, signatureKey } from '../kiosk/signature-store.ts';
import {
  resealSignatureRow,
  type SignatureMove,
  type SignatureRaw,
  signatureObjectOf,
} from './repo-reseal.ts';

import { type Step, unreadable } from './reseal-plan.ts';

// Reseal of the signatures (docs/runbooks/kek-compromise.md): the ciphertext is an R2 object, the key data is
// in the acceptance row. Each is opened, sealed again under a fresh data key into a new object of its own,
// the row is moved to it by compare-and-set, and the object that was read is deleted. A lost compare-and-set
// deletes the new object instead, so the original stays intact and readable. Overlapping runs cannot touch each other's objects.

const bytes = (v: unknown): Uint8Array =>
  v instanceof Uint8Array
    ? v
    : v instanceof ArrayBuffer
      ? new Uint8Array(v)
      : Uint8Array.from(v as number[]);

/** A signature ready to move: the row's move and the new object's ciphertext. */
export interface SignatureReseal extends SignatureMove {
  orgId: string;
  ciphertext: Uint8Array;
}

/** Opens each signature and seals it again; one whose object is gone or does not open gets no write. */
export async function planSignatureReseal(
  ctx: ServiceContext,
  ring: KekRing,
  rows: readonly SignatureRaw[],
): Promise<Step<SignatureReseal>[]> {
  const steps: Step<SignatureReseal>[] = [];
  for (const row of rows) {
    const object = await ctx.env.BUCKET.get(signatureKey(row.org_id, row.pk, row.signature_object));
    if (!object) {
      // A run that moved the row meanwhile deleted the object read here: read it again, not a failure.
      const now = await signatureObjectOf(ctx.env.DB, row.org_id, row.pk);
      steps.push({ pk: row.pk, write: null, moved: now !== row.signature_object });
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
        fromObject: row.signature_object,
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
    // Each attempt writes its own object, so it can only ever delete what it wrote or what it replaced.
    const toObject = ctx.ids.token();
    const next = signatureKey(w.orgId, w.pk, toObject);
    await ctx.env.BUCKET.put(next, w.ciphertext);
    let moved = false;
    try {
      moved = await resealSignatureRow(ctx.env.DB, w, { object: toObject, key: next });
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
      await ctx.env.BUCKET.delete(signatureKey(w.orgId, w.pk, w.fromObject));
    } catch {
      // The row names the new object; the old one has no row and the orphan sweep removes it.
      ctx.log.warn('keys.reseal', { code: 'KEK_RESEAL_SIGNATURE_LEFT', orgId: w.orgId });
    }
  }
  return won;
}
