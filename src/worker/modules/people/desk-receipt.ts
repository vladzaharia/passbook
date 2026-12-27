import type { z } from 'zod';
import type { DeskReceiptSchema } from '../../../shared/contracts/scan-profile-desk.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { profileActorDigest } from '../scan/profile-checks.ts';
import { requireDeskActor } from './desk-challenge.ts';
import { deskPermission } from './repo-desk-challenge.ts';
import { deskReceipt } from './repo-desk-receipt.ts';

export async function readDeskReceipt(
  ctx: ServiceContext,
  actor: ScanActor,
  input: z.infer<typeof DeskReceiptSchema>,
) {
  requireDeskActor(actor);
  const permission = await deskPermission(ctx.env.DB, actor);
  if (!permission?.mayOpen) throw new NotFoundError();
  const receipt = await deskReceipt(
    ctx.env.DB,
    actor,
    input.receiptFor,
    await profileActorDigest(actor),
  );
  if (!receipt) throw new NotFoundError();
  return receipt;
}
