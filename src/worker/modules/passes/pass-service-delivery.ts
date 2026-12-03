import { issueToken } from '../../platform/capability-token.ts';
import {
  AppError,
  appSessionScope,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import type { DeliveryActor } from '../delivery/delivery-actor.ts';
import { enqueuePassEmail } from '../delivery/issuance-intent.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { recordPassEvent } from '../events/record.ts';
import { assertPassDetailReadable } from './detail.ts';
import type { TenantPassWrite } from './http.ts';
import { assertLinkedDeliveryAdmin } from './linked-delivery.ts';
import { getPassForWrite } from './pass-access.ts';
import { passLinks } from './pass-links.ts';
import { setDownloadToken } from './repo.ts';
import { setDownloadTokenGranted } from './repo-pass-grants.ts';
import type { ScopeArg } from './scope.ts';
import type { Actor } from './service.ts';

export async function rotateLink(
  ctx: ServiceContext,
  actor: Actor,
  passId: string,
  scope: ScopeArg,
  authority?: TenantPassWrite,
  /** The route asked the person to sign in again; a linked pass needs it. */
  steppedUp = false,
) {
  const pass = await getPassForWrite(ctx.env.DB, passId, scope);
  await assertLinkedDeliveryAdmin(ctx, pass, actor, authority, steppedUp);
  const token = await issueToken(ctx.env, 'pass', passId, pass.orgId, ctx.ids.token());
  const tokenSet = authority
    ? await setDownloadTokenGranted(ctx, pass, token, authority)
    : await setDownloadToken(ctx.env.DB, pass, token, ctx.clock.now());
  if (!tokenSet)
    throw new ConflictError('The pass or authorization changed. Retry.', 'PASS_CONFLICT');
  await recordAudit(ctx, {
    orgId: pass.orgId,
    actorType: actor.type,
    actorId: actor.id,
    action: 'pass.rotate_link',
    targetType: 'pass',
    targetId: passId,
  });
  await recordPassEvent(ctx, {
    orgId: pass.orgId,
    passId,
    mode: pass.mode,
    kind: 'pass.link_rotated',
    actor,
  });
  const rotated = { ...pass, downloadToken: token.mac, linkGeneration: pass.linkGeneration + 1 };
  const links = await passLinks(ctx, rotated, 'resend', token.token);
  if (!links) throw new ForbiddenError();
  const { publicUrl, downloadUrl } = links;
  await assertPassDetailReadable(ctx, rotated, authority);
  // The old link is dead: the holder gets the new one at their own address.
  if (rotated.holderEmail && rotated.removedAt === null) {
    try {
      await enqueuePassEmail(ctx, {
        passId,
        to: rotated.holderEmail,
        attach: false,
        expected: rotated,
        auditEntry: {
          orgId: pass.orgId,
          actorType: actor.type,
          actorId: actor.id,
          action: 'pass.resend_email',
          targetType: 'pass',
          targetId: passId,
          detail: { source: 'rotate_link' },
        },
        ...(authority ? { authority } : {}),
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      // The new link is returned to the caller either way; a refused mail is logged, not fatal.
      ctx.log.warn('pass.rotate_link_mail_failed', {
        orgId: pass.orgId,
        code: 'PASS_ROTATE_MAIL_FAILED',
        cause: error.code,
      });
    }
  }
  return { publicUrl, downloadUrl };
}

/** A pass or bundle link is a credential: sending it to an address other than the holder's takes an org admin. */
export function mayMailElsewhere(actor: Actor, authority?: TenantPassWrite): boolean {
  return (
    actor.type === 'user' && authority?.kind === 'session' && authority.roles.includes('org_admin')
  );
}

export async function resendEmail(
  ctx: ServiceContext,
  actor: Actor,
  passId: string,
  input: { to?: string; attach?: boolean },
  scope: ScopeArg,
  authority?: TenantPassWrite,
  /** A deferred run's starter: the queueing batch proves its revisions. */
  queuedFor?: DeliveryActor[],
  /** A bulk run: its id goes in the audit. */
  runId?: string,
  /** The route asked the person to sign in again; a linked pass needs it. */
  steppedUp = false,
): Promise<void> {
  // An app session sends to the holder's own address only: a stolen phone cannot mail the pass elsewhere.
  if (ctx.client === 'app' && (input.to !== undefined || input.attach !== undefined))
    throw appSessionScope();
  let pass = await getPassForWrite(ctx.env.DB, passId, scope);
  const linked = await assertLinkedDeliveryAdmin(
    ctx,
    pass,
    actor,
    authority,
    steppedUp && !runId && !queuedFor,
  );
  if (pass.removedAt !== null)
    throw new ConflictError('This pass was removed from Wallet. Restore it first.', 'PASS_REMOVED');
  const to = input.to ?? pass.holderEmail;
  if (!to) throw new ValidationError('The pass has no holder email.', [], 'NO_RECIPIENT');
  // Only an organization admin may send the pass link to another address; keys and operators send to the holder.
  if (to.toLowerCase() !== pass.holderEmail?.toLowerCase() && !mayMailElsewhere(actor, authority))
    throw new ValidationError('Only the holder email can be used.', [], 'RECIPIENT_NOT_HOLDER');
  // A badge pass's old link may be spent: the mail carries a new one, after every check that can refuse.
  if (linked) {
    await rotateLink(ctx, actor, passId, scope, authority, true);
    pass = await getPassForWrite(ctx.env.DB, passId, scope);
  }
  await enqueuePassEmail(ctx, {
    passId,
    to,
    // A developer org's mail carries no pass file, whatever the caller asks.
    // A badge pass is mailed as a link only: a file in the mailbox would outlive the single use.
    attach: (input.attach ?? false) && !linked && !(await isPreviewOnlyOrg(ctx.env.DB, pass.orgId)),
    expected: pass,
    ...(linked ? { linkedResend: true } : {}),
    auditEntry: {
      orgId: pass.orgId,
      actorType: actor.type,
      actorId: actor.id,
      action: 'pass.resend_email',
      targetType: 'pass',
      targetId: passId,
      ...(runId ? { detail: { runId } } : {}),
    },
    ...(authority ? { authority } : {}),
    ...(queuedFor ? { queuedFor } : {}),
    ...(runId ? { bulkRunId: runId } : {}),
  });
}
