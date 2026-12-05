import { loadKekRing } from '../../platform/crypto.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { openTagKey } from './keyset-seal.ts';
import { ZERO16 } from './ntag424/bytes.ts';
import { scopeOf } from './program-hold.ts';
import { metaKeyOf, newKeys } from './program-keys.ts';
import { openAdmin } from './program-seal.ts';
import { rekeyTargetByRef } from './repo-program-rekey.ts';
import type { ProgramRow } from './repo-programs.ts';

/** The keys a keyed tag holds now, as the server has them. K3 and K4 are zeros when the supplier's were never given (`skip`). */
export interface RekeyOld {
  tagId: string;
  /** How many rekeys the tag has had; the version byte of its slots alternates with it. */
  gen: number;
  keys: Uint8Array[];
  /** Slots whose old key is unknown: a rekey leaves them alone. */
  skip: number[];
}

const isZero = (k: Uint8Array) => k.every((b) => b === 0);

/**
 * The key-version byte a rekey writes to every slot. It alternates with the rekey count (the keyset version,
 * then that version with the top bit set, and back), so a tag torn halfway tells a slot already changed from one
 * not yet, even when the key itself stays the same (K1). Versions stay under 128; a bigger one is not rekeyable.
 */
export const rekeyByte = (keyVersion: number, gen: number): number | null =>
  keyVersion >= 128 ? null : (gen + 1) % 2 === 1 ? keyVersion ^ 0x80 : keyVersion;

/**
 * Loads what a rekey of this tag starts from, or null when it is not rekeyable here: no per-tag file key or no
 * admin keys, a different keyset, a K0 that is the factory zeros, or a K1 whose version is gone.
 */
export async function loadRekey(
  ctx: ServiceContext,
  row: Pick<ProgramRow, 'orgId' | 'mode' | 'keysetId' | 'tagRef'>,
): Promise<RekeyOld | null> {
  const target = await rekeyTargetByRef(ctx.env.DB, row.orgId, row.mode, row.tagRef);
  if (!target || target.keysetId !== row.keysetId) return null;
  const scope = scopeOf(row);
  const ring = await loadKekRing(ctx.env);
  const admin = await openAdmin(ring, scope, target.tagId, target.admin);
  if (isZero(admin.k0)) return null;
  const k2 = await openTagKey(ring, scope, target.tagId, target.sun);
  const meta = await metaKeyOf(ctx, scope, target.adminVersion);
  if (!meta) return null;
  const keys = [admin.k0, meta, k2, admin.k3, admin.k4];
  return {
    tagId: target.tagId,
    gen: target.gen,
    keys,
    skip: [3, 4].filter((n) => isZero(keys[n] as Uint8Array)),
  };
}

/** New keys for a rekey: K1 stays the version's meta key, a slot that is skipped stays zeros so later rekeys skip it too. */
export function rekeyKeys(meta: Uint8Array, skip: number[]): Uint8Array[] {
  return newKeys(meta).map((k, n) => (skip.includes(n) ? ZERO16 : k));
}

export interface RekeyPlan {
  old: Uint8Array[];
  skip: number[];
}

/**
 * From the key versions the tag reports for slots 1 to 4: a slot is already changed when it reads the new byte,
 * and the changed ones are a prefix of the slots the script changes (it goes in order). Each ChangeKey then gets
 * the key its slot holds now: the intended one where changed, the stored one otherwise. Null: not a torn rekey.
 */
export function rekeyProbePlan(
  bodies: Uint8Array[],
  intended: Uint8Array[],
  old: RekeyOld,
  newByte: number,
): RekeyPlan | null {
  const keys: Uint8Array[] = [];
  let open = false;
  for (let n = 1; n <= 4; n++) {
    const v = bodies[n - 1];
    if (v?.length !== 1) return null;
    if (old.skip.includes(n)) {
      keys.push(old.keys[n] as Uint8Array);
      continue;
    }
    const changed = v[0] === newByte;
    if (changed && open) return null;
    if (!changed) open = true;
    keys.push((changed ? intended : old.keys)[n] as Uint8Array);
  }
  return { old: keys, skip: old.skip };
}
