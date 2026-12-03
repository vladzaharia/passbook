import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from './http.ts';
import {
  claimLinkUse,
  hasActiveBadgeLink,
  type LinkUseKind,
  releaseLinkUse,
  spendCurrentLinks,
} from './repo-linked.ts';
import type { Actor } from './service.ts';

export { hasActiveBadgeLink, notBadgeLinked } from './repo-linked.ts';

/** The link of a staff badge pass was already used: only an admin can give a new one. */
export const linkUsed = () =>
  new ForbiddenError(
    'This link was already used, or the download did not finish. Ask an admin for a new link.',
    'BADGE_LINK_USED',
  );

/** A holder cannot resend a badge pass: its link goes out only through an admin. */
export const holderResendRefused = () =>
  new ForbiddenError('Ask an admin for a new link.', 'BADGE_LINKED_ADMIN_ONLY');

/**
 * What an outlet does with a linked staff badge pass: `withhold` the file or URL (the caller drops it),
 * `refuse` (throws `refusal`), or spend one use of the link (`download`, `google`, `samsung`).
 */
export type LinkedOutlet = 'withhold' | 'refuse' | LinkUseKind;

/**
 * The one choke point for anything that hands out a pass file, a wallet save or a live link: every
 * such outlet calls this before it does. An unlinked pass passes untouched. `giveBack` returns a spent
 * use once, and only the claim this call made.
 */
export async function guardLinkedOutlet(
  ctx: ServiceContext,
  pass: { id: string; linkGeneration: number },
  outlet: LinkedOutlet,
  refusal: () => Error = holderResendRefused,
): Promise<{ linked: boolean; giveBack: () => Promise<void> }> {
  const none = async () => {};
  if (outlet === 'withhold' || outlet === 'refuse') {
    const linked = await hasActiveBadgeLink(ctx.env.DB, pass.id);
    if (linked && outlet === 'refuse') throw refusal();
    return { linked, giveBack: none };
  }
  const now = ctx.clock.now();
  const use = { passId: pass.id, kind: outlet, generation: pass.linkGeneration };
  const claim = await claimLinkUse(ctx.env.DB, { ...use, now });
  if (claim === 'unlinked') return { linked: false, giveBack: none };
  if (claim === 'used') throw linkUsed();
  let given = false;
  return {
    linked: true,
    giveBack: async () => {
      if (given) return;
      given = true;
      await releaseLinkUse(ctx.env.DB, { ...use, usedAt: now });
    },
  };
}

/** Spends one use of a linked pass's link; kept for outlets that only need the give-back. */
export async function spendLinkUse(
  ctx: ServiceContext,
  pass: { id: string; linkGeneration: number },
  kind: LinkUseKind,
): Promise<() => Promise<void>> {
  return (await guardLinkedOutlet(ctx, pass, kind)).giveBack;
}

/** Linking a pass spends the link it already has out in the world (the issuance mail). */
export const spendOutstandingLinks = (ctx: ServiceContext, passId: string) =>
  spendCurrentLinks(ctx.env.DB, passId, ctx.clock.now());

/**
 * A linked pass is mailed or re-linked by an org admin signed in again, never by the holder, a key, a
 * bulk run or the scanning app. The route asks for the step-up; this refuses every other caller.
 */
export async function assertLinkedDeliveryAdmin(
  ctx: ServiceContext,
  pass: { id: string },
  actor: Actor,
  authority: TenantPassWrite | undefined,
  proven: boolean,
): Promise<boolean> {
  if (!(await hasActiveBadgeLink(ctx.env.DB, pass.id))) return false;
  const admin =
    proven &&
    ctx.client !== 'app' &&
    actor.type === 'user' &&
    authority?.kind === 'session' &&
    authority.roles.includes('org_admin');
  if (!admin)
    throw new ForbiddenError(
      'A badge pass link needs an admin signed in again.',
      'BADGE_LINKED_ADMIN_ONLY',
    );
  return true;
}
