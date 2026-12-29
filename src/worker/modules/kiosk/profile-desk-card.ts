import type {
  CardOnlyInput,
  CardOnlyOutcome,
  CardOnlySave,
  CardOnlyView,
} from '../../../shared/contracts/scan-card-only.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { previewCardOnly, saveCardOnly, viewCardOnly } from '../people/card-only.ts';
import { recordCardOutcome } from '../people/card-outcome.ts';
import type { ScanActor } from '../scan/actor.ts';
import { kioskDeskCase } from './profile-desk-case.ts';
import { kioskCardReceipt } from './repo-profile-desk-cases.ts';

export async function previewKioskCard(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyInput,
) {
  return previewCardOnly(ctx, actor, input, await kioskDeskCase(ctx, actor, input.caseId));
}
export async function saveKioskCard(ctx: ServiceContext, actor: ScanActor, input: CardOnlySave) {
  return saveCardOnly(ctx, actor, input, await kioskDeskCase(ctx, actor, input.caseId));
}
export async function viewKioskCard(ctx: ServiceContext, actor: ScanActor, input: CardOnlyView) {
  return viewCardOnly(ctx, actor, input, await kioskDeskCase(ctx, actor, input.caseId));
}
export async function outcomeKioskCard(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CardOnlyOutcome,
) {
  const receipt = await kioskCardReceipt(ctx.env.DB, actor, input.receiptId);
  if (!receipt)
    throw new NotFoundError('This desk case is unavailable.', 'PROFILE_DESK_UNAVAILABLE');
  return recordCardOutcome(
    ctx,
    actor,
    input,
    await kioskDeskCase(ctx, actor, receipt.caseId, 'resolved'),
  );
}
