import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from './http.ts';
import {
  claimLinkUse,
  hasActiveBadgeLink,
  type LinkUseKind,
  releaseLinkUse,
} from './repo-linked.ts';
import type { Actor } from './service.ts';

export { hasActiveBadgeLink };

/** The link of a staff badge pass was already used: only an admin can give a new one. */
export const linkUsed = () =>
  new ForbiddenError('This link was already used. Ask an admin for a new link.', 'BADGE_LINK_USED');

/** A holder cannot resend a badge pass: its link goes out only through an admin. */
export const holderResendRefused = () =>
  new ForbiddenError('Ask an admin for a new link.', 'BADGE_LINKED_ADMIN_ONLY');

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

/**
 * Spends a linked pass's one use of this link. Any other pass passes untouched. The returned function
 * gives the use back when nothing was delivered.
 */
export async function spendLinkUse(
  ctx: ServiceContext,
  pass: { id: string; linkGeneration: number },
  kind: LinkUseKind,
): Promise<() => Promise<void>> {
  const none = async () => {};
  if (!(await hasActiveBadgeLink(ctx.env.DB, pass.id))) return none;
  const use = { passId: pass.id, kind, generation: pass.linkGeneration };
  if (!(await claimLinkUse(ctx.env.DB, { ...use, now: ctx.clock.now() }))) throw linkUsed();
  return () => releaseLinkUse(ctx.env.DB, use);
}
