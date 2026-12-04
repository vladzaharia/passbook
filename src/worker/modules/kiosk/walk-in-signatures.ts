import type { z } from 'zod';
import type { KioskWalkInSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import type { AcceptanceInsert } from './repo-walk-in.ts';
import { deleteSignatures, putSignature, type SignatureColumns } from './signature-store.ts';

type Body = z.infer<typeof KioskWalkInSchema>;

/** Stores each drawn signature and returns the acceptance rows; `keys` lists the objects to clean up on failure. */
export async function storeAcceptances(
  ctx: ServiceContext,
  actor: ScanActor,
  scannerId: string,
  body: Body,
  pngs: readonly (Uint8Array | null)[],
  keys: string[],
): Promise<AcceptanceInsert[]> {
  const rows: AcceptanceInsert[] = [];
  for (const [i, a] of body.acceptances.entries()) {
    const id = ctx.ids.id();
    const png = pngs[i];
    let signature: SignatureColumns | null = null;
    if (png) {
      try {
        signature = await putSignature(ctx, { orgId: actor.orgId, acceptanceId: id, png });
      } catch (error) {
        ctx.log.error('kiosk.walk_in.signature_store_failed', {
          orgId: actor.orgId,
          scannerId,
          code: 'KIOSK_SIGNATURE_UNAVAILABLE',
        });
        throw new AppError(
          'KIOSK_SIGNATURE_UNAVAILABLE',
          503,
          'Signing is unavailable. Try again or see the desk.',
          { cause: error },
        );
      }
      keys.push(signature.signatureKey);
    }
    rows.push({
      id,
      versionId: a.versionId,
      signerRole: a.signerRole,
      typedName: a.typedName,
      minorName: a.minorName ?? null,
      signature,
    });
  }
  return rows;
}

/** Deletes the objects of an attempt that did not commit; a failure is logged, never thrown. */
export async function dropSignatures(
  ctx: ServiceContext,
  orgId: string,
  scannerId: string,
  keys: string[],
): Promise<void> {
  if (keys.length === 0) return;
  await deleteSignatures(ctx, keys).catch((e: unknown) =>
    ctx.log.error('kiosk.walk_in.cleanup_failed', {
      orgId,
      scannerId,
      code: 'KIOSK_SIGNATURE_CLEANUP',
      cause: e instanceof Error ? e.name : 'unknown',
    }),
  );
}
