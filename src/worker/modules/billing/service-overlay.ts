import type { Overlay } from '../../../shared/catalog/types.ts';
import type { AcceptOverlayInput, OverlayDto } from '../../../shared/contracts/billing-overlay.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { activeOverlay, type OverlayRow, type OverlayWrite, writeOverlay } from './repo-overlay.ts';
import { dtoOf, prepareOverlay, termsOf } from './service-overlay-prepare.ts';

/** The overlay as the rater reads it (`rateMonth({ plan: 'enterprise', overlay })`). */
export const overlayOf = (r: OverlayRow): Overlay => {
  const t = termsOf(r);
  return {
    id: r.id,
    orgId: r.org_id,
    catalogVersion: r.catalog_version,
    basePlan: 'enterprise',
    interval: t.interval,
    priceMinor: t.priceMinor,
    termMonths: t.termMonths,
    netDays: t.netDays,
    meters: t.meters,
    includedAddons: t.includedAddons,
    values: t.values,
    contract: t.contract,
    acceptedAt: r.accepted_at,
  };
};

/** The overlay in force for the org. */
export async function readOverlay(ctx: ServiceContext, orgId: string): Promise<OverlayDto> {
  const row = await activeOverlay(ctx.env.DB, orgId);
  if (!row) throw new NotFoundError('This organization has no custom plan.', 'OVERLAY_NOT_FOUND');
  return dtoOf(row);
}

/** One commit; `extra` adds statements to the same grant (a quote's own update and audit row). */
export async function commitOverlay(
  ctx: ServiceContext,
  w: OverlayWrite,
  extra?: Parameters<typeof writeOverlay>[2],
): Promise<void> {
  try {
    await writeOverlay(ctx, w, extra);
  } catch (error) {
    // A change that landed between the read and the write moved the subscription or the revision: the batch aborted whole.
    if (
      (error instanceof ConflictError && error.code === 'BILLING_CHANGED') ||
      classifyD1Error(error)?.kind === 'unique'
    )
      throw new ConflictError('The plan changed. Reload and retry.', 'BILLING_CHANGED');
    throw error;
  }
}

/**
 * A platform admin accepts the negotiated terms of an Enterprise org. The overlay is stored and a subscription
 * on it replaces the org's own, from now; the entitlements follow through the grant layer. The same terms again
 * return the overlay in force. Below the plan floor a note is required.
 */
export async function acceptOverlay(
  ctx: ServiceContext,
  actor: Actor,
  admin: PlatformCaller,
  orgId: string,
  input: AcceptOverlayInput,
): Promise<OverlayDto> {
  const prepared = await prepareOverlay(ctx, actor, admin, orgId, input);
  if ('unchanged' in prepared) return prepared.unchanged;
  await commitOverlay(ctx, prepared.write);
  ctx.log.info('billing.overlay_accepted', { orgId, overlayId: prepared.overlayId });
  return readOverlay(ctx, orgId);
}
