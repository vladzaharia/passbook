import type { Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { GUEST_CODE_MAX_WINDOW_MS } from '../../../shared/contracts/guest-codes.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import type { QuadPlan } from './repo.ts';
import {
  type GuestRow,
  liveGuestRow,
  liveGuestRows,
  retireGuestRow,
  swapGuestRow,
} from './repo-guest.ts';
import {
  guestTextOfPlan,
  isQuadCollision,
  planGuestQuad,
  QuadCodeExhaustedError,
} from './service.ts';

/** What happens to a pass's guest code: the next generation's row, or null when no code was free (it is revoked). */
export interface GuestRotation {
  plan: QuadPlan | null;
}

/** The next generation's row for a pass's live guest code, with the same end of window; null when the pass has no live one. */
export async function planGuestRotation(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<GuestRotation | null> {
  const row = await liveGuestRow(ctx.env.DB, pass.orgId, pass.id);
  return row ? { plan: await planNext(ctx, { ...pass, mode: row.mode }, row) } : null;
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

const BATCH = 10;

/**
 * Every live guest code of an org and mode moves to the next generation (the old codes stop working at the
 * kiosk), in batches of one commit each; a code with none free is revoked. Returns how many rows changed.
 */
export async function rotateOrgGuestRows(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
): Promise<number> {
  // Every row is read before any is swapped: the new rows sort after the old ones and are not met again.
  const all: Awaited<ReturnType<typeof liveGuestRows>> = [];
  for (;;) {
    const page = await liveGuestRows(ctx.env.DB, orgId, mode, 500, all[all.length - 1]?.id ?? '');
    all.push(...page);
    if (page.length < 500) break;
  }
  let changed = 0;
  for (let at = 0; at < all.length; at += BATCH) {
    const rows = all.slice(at, at + BATCH);
    const commit = async (part: typeof rows) => {
      const plans = await Promise.all(
        part.map((r) => planNext(ctx, { id: r.passId, orgId, mode }, r)),
      );
      const now = ctx.clock.now();
      const g = jobGrant(ctx, {
        purpose: 'org_mode.job.quad.guest_rotate_all',
        job: 'quad.guest_rotate_all',
        orgId,
        mode,
        tables: ['pass_quad_codes'],
      });
      part.forEach((r, i) => {
        const plan = plans[i] ?? null;
        if (plan) swapGuestRow(g, r.id, plan, now);
        else retireGuestRow(g, r.id, now);
      });
      await g.commit();
    };
    try {
      await commit(rows);
    } catch (error) {
      if (!isQuadCollision(error)) throw error;
      // Another mint took a code first: one row at a time, each planned again against what is taken now.
      for (const r of rows) await commit([r]);
    }
    changed += rows.length;
  }
  return changed;
}
