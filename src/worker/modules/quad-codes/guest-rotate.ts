import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { GUEST_CODE_MAX_WINDOW_MS } from '../../../shared/contracts/guest-codes.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import type { QuadPlan } from './repo.ts';
import { type GuestRow, liveGuestRow } from './repo-guest.ts';
import { guestTextOfPlan, planGuestQuad, QuadCodeExhaustedError } from './service.ts';

/** What happens to a pass's guest code: the next generation's row, or null when no code was free (it is revoked). */
export interface GuestRotation {
  plan: QuadPlan | null;
  /** The end of window the row had when read (null: none), so a change made meanwhile refuses the transfer. */
  from: number | null;
}

/** The next generation's row for a pass's live guest code, with the same end of window; null when the pass has no live one. */
export async function planGuestRotation(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<GuestRotation | null> {
  const row = await liveGuestRow(ctx.env.DB, pass.orgId, pass.id);
  return row
    ? { plan: await planNext(ctx, { ...pass, mode: row.mode }, row), from: row.expiresAt }
    : null;
}

async function planNext(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode },
  row: GuestRow,
): Promise<QuadPlan | null> {
  try {
    return await planGuestQuad(
      ctx,
      pass,
      row.expiresAt ?? ctx.clock.now() + GUEST_CODE_MAX_WINDOW_MS,
    );
  } catch (error) {
    if (error instanceof QuadCodeExhaustedError) return null;
    throw error;
  }
}

/**
 * A transfer's guest side: the rotation, the new code the build opens the sentinel to, and the content with a
 * revoked code's field cleared (the sentinel opens to nothing without a live row, but nothing is left behind).
 */
export async function guestForTransfer<C extends { personalization: Personalization }>(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
  content: C,
): Promise<{ guest: GuestRotation | null; guestText?: string; content: C }> {
  const guest = await planGuestRotation(ctx, pass);
  if (!guest) return { guest, content };
  if (guest.plan) return { guest, guestText: await guestTextOfPlan(ctx, guest.plan), content };
  const cleared = clearGuestSentinel(content.personalization);
  return { guest, content: { ...content, personalization: cleared } };
}

/** A revoked guest code's field cleared: nothing is left behind where the sentinel stood. */
export const clearGuestSentinel = (personalization: Personalization): Personalization =>
  Object.fromEntries(
    Object.entries(personalization).map(([k, v]) => [k, v === GUEST_CODE_SENTINEL ? '' : v]),
  );
