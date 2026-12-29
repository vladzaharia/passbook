import type {
  GuestAllowancePage,
  GuestAllowanceRequest,
} from '../../../shared/contracts/scan-guest-allowances.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { rolesGranting } from '../orgs/access.ts';
import { loadManageEvent } from './events.ts';
import { allowanceRows, createAllowance, type GuestManager } from './repo-guest-allowances.ts';

const changed = () =>
  new ConflictError('Reload the event and choose a membership again.', 'SCAN_EVENT_CHANGED');

export async function guestEvent(ctx: ServiceContext, authority: GuestManager, id: string) {
  if (
    authority.mode !== 'test' ||
    authority.capability !== 'scanning:manage' ||
    !authority.roles.some((r) => rolesGranting('passes:read').includes(r)) ||
    !authority.roles.some((r) => rolesGranting('passes:operate').includes(r))
  )
    throw new ForbiddenError();
  return loadManageEvent(ctx, id, authority.userId, authority);
}

async function current(
  ctx: ServiceContext,
  authority: GuestManager,
  id: string,
  filter: { after?: string | undefined; passId?: string },
) {
  const event = await guestEvent(ctx, authority, id);
  const snapshot = await allowanceRows(ctx, authority, event, filter);
  const rows = (snapshot?.rows ?? [])
    .slice(0, 30)
    .map(({ passId, title, ownerGeneration, allowanceId, included, remaining }) => ({
      passId,
      title,
      ownerGeneration,
      allowance:
        allowanceId && included !== null && remaining !== null
          ? { id: allowanceId, passId, included, remaining }
          : null,
    }));
  return {
    event,
    page: {
      eventRevision: event.configEpoch,
      arrivals: snapshot?.arrivals ?? null,
      items: rows,
      nextCursor: snapshot && snapshot.rows.length > 30 ? (rows[29]?.passId ?? null) : null,
    },
  };
}

export async function guestAllowancePage(
  ctx: ServiceContext,
  authority: GuestManager,
  id: string,
  after?: string,
): Promise<GuestAllowancePage> {
  return (await current(ctx, authority, id, { after })).page;
}

/** One issuance per event and sponsor. A retry can recover its remaining allowance, never replenish it. */
export async function assignGuestAllowance(
  ctx: ServiceContext,
  authority: GuestManager,
  id: string,
  input: GuestAllowanceRequest,
) {
  const { event, page } = await current(ctx, authority, id, { passId: input.passId });
  const member = page.items.at(0);
  if (
    !member ||
    member.ownerGeneration !== input.ownerGeneration ||
    page.eventRevision !== input.eventRevision ||
    (member.allowance && member.allowance.included !== input.included)
  )
    throw changed();
  if (member.allowance) return member.allowance;
  const op = createAllowance(ctx, authority, event, input);
  await op.commit();
  return { id: op.id, passId: input.passId, included: input.included, remaining: input.included };
}
