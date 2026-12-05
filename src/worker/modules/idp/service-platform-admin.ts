import type {
  PlatformAdminMember,
  PlatformAdminResult,
} from '../../../shared/contracts/idp-access.ts';
import { PLATFORM_ADMIN_COPY as COPY } from '../../../shared/copy/platform-admin.ts';
import { platformAdminGrantedEmail } from '../../email/platform-admin-granted.ts';
import type { Actor } from '../../platform/actor.ts';
import { batch } from '../../platform/db.ts';
import { baseUrl } from '../../platform/env.ts';
import { ConflictError, UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { recordAudit } from '../audit/service.ts';
import { configuredNames } from '../auth/service.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { requireUser } from '../users/service.ts';
import { auditActorOf, bindingActorOf, byUserOf } from './actor.ts';
import { idpClient, idpConfigured } from './client.ts';
import { endSessions } from './effects.ts';
import { idpCodeOf } from './errors.ts';
import { needBinding } from './ops-start.ts';
import {
  adminEmails,
  adminMembers,
  insertAdminGrantStmt,
  liveAdminGrant,
  markGroup,
  owedGroupRemoval,
  revokeUnlessLast,
  signedInSubjects,
} from './repo-platform-admin.ts';
import { identityOfSubject } from './repo-sources.ts';

const ROLE = 'platform_admin';
const refused = (message: string, code: string) => new ConflictError(message, code);

const writeCtx = (ctx: ServiceContext, actor: Actor, reason: string) => ({
  ref: `${reason}-${ctx.requestId ?? ctx.ids.id()}`,
  reason,
  actor: bindingActorOf(actor),
});

/** The one Polaris ID account of an active user who has signed in with it. */
async function targetSubject(ctx: ServiceContext, userId: string) {
  const user = await requireUser(ctx, userId);
  const accounts = await signedInSubjects(ctx.env.DB, userId);
  const [only] = accounts;
  if (user.status !== 'active' || accounts.length !== 1 || !only?.used)
    throw refused(COPY.target, 'IDP_ADMIN_TARGET');
  return { user, subject: only.subject };
}

async function mailAdmins(ctx: ServiceContext, who: string): Promise<void> {
  const mail = platformAdminGrantedEmail(baseUrl(ctx.env), who);
  const mailer = createEmailBindingMailer(ctx.env);
  let failed = 0;
  for (const to of await adminEmails(ctx.env.DB)) {
    try {
      await mailer.send({ to, ...mail });
    } catch {
      // Provider errors can carry message content, so none is logged.
      failed++;
    }
  }
  if (failed)
    ctx.log.error('idp.platform_admin_mail', { code: 'PLATFORM_ADMIN_MAIL_FAILED', failed });
}

/** Whether Polaris ID already lists the subject in the admin group. Null when it cannot be read. */
async function inGroup(
  ctx: ServiceContext,
  actor: Actor,
  subject: string,
): Promise<boolean | null> {
  try {
    const snap = await idpClient(ctx.env, ctx.log).snapshot({
      ...writeCtx(ctx, actor, 'platform_admin_read'),
      dryRun: true,
    });
    return snap.roles[ROLE]?.members.some((m) => m.subject === subject) ?? false;
  } catch (error) {
    ctx.log.warn('idp.platform_admin_snapshot', { code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE' });
    return null;
  }
}

/**
 * Makes a user a platform admin: the grant in D1 first (the sign-in gate), then the Polaris ID group. `confirm`:
 * the person is already in the group in Polaris ID, so only the grant is written. A repeat changes nothing; a
 * repeat after a failed group write adds the membership.
 */
export async function grantPlatformAdmin(
  ctx: ServiceContext,
  actor: Actor,
  userId: string,
  mode: 'grant' | 'auto',
): Promise<PlatformAdminResult> {
  needBinding(ctx);
  const rpc = idpClient(ctx.env, ctx.log);
  if (!(await rpc.health()).features.protectedMembers)
    throw new UnavailableError('Polaris ID cannot change admins yet.', 'IDP_UNAVAILABLE');
  const db = ctx.env.DB;
  const { user, subject } = await targetSubject(ctx, userId);
  const confirm = mode === 'auto' && (await inGroup(ctx, actor, subject)) === true;
  const live = await liveAdminGrant(db, userId);
  const grantId = ctx.ids.id();
  if (!live) {
    await batch(db, [
      insertAdminGrantStmt(db, {
        id: grantId,
        userId,
        grantedBy: await byUserOf(db, actor),
        now: ctx.clock.now(),
      }),
      auditStmt(db, ctx, {
        ...auditActorOf(actor),
        action: confirm ? 'idp.platform_admin_confirm' : 'idp.platform_admin_grant',
        targetType: 'user',
        targetId: userId,
        detail: {},
      }),
    ]);
    await mailAdmins(ctx, user.primary_email);
  }
  if (confirm) return { userId, platformAdmin: true, group: 'external' };
  // A retry after a failed write finds a grant with no mark and adds the membership; `already` leaves it unmarked.
  const row = live ?? (await liveAdminGrant(db, userId));
  if (row?.idp_group === 'added') return { userId, platformAdmin: true, group: 'in' };
  const result = await rpc.setProtectedMember(
    subject,
    ROLE,
    true,
    writeCtx(ctx, actor, 'platform_admin_grant'),
  );
  if (result.result === 'added' && row) {
    await markGroup(db, row.id, 'added');
    return { userId, platformAdmin: true, group: 'in' };
  }
  return { userId, platformAdmin: true, group: result.result === 'already' ? 'external' : 'in' };
}

/**
 * Ends a platform admin. The grant and the person's admin sessions end first, whatever Polaris ID answers; the
 * group removal follows, and a failed one stays owed (`queued`) until the next removal call. A membership PassBook
 * did not add is left alone.
 */
export async function removePlatformAdmin(
  ctx: ServiceContext,
  actor: Actor,
  userId: string,
): Promise<PlatformAdminResult> {
  const db = ctx.env.DB;
  if (actor.userId === userId) throw refused(COPY.self, 'IDP_ADMIN_SELF');
  const user = await requireUser(ctx, userId);
  const subjects = (await signedInSubjects(db, userId)).map((a) => a.subject);
  const pinned = configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_SUBJECTS');
  if (subjects.some((s) => pinned.includes(s))) throw refused(COPY.pinned, 'IDP_ADMIN_PINNED');
  const live = await liveAdminGrant(db, userId);
  const owed = await owedGroupRemoval(db, userId);
  if (!live && owed.length === 0) return { userId, platformAdmin: false, group: 'none' };
  const ended = live
    ? await revokeUnlessLast(db, {
        userId,
        by: await byUserOf(db, actor),
        now: ctx.clock.now(),
      })
    : false;
  if (live && !ended && (await liveAdminGrant(db, userId)))
    throw refused(COPY.last, 'IDP_ADMIN_LAST');
  if (ended) {
    await recordAudit(ctx, {
      ...auditActorOf(actor),
      action: 'idp.platform_admin_revoke',
      targetType: 'user',
      targetId: userId,
      detail: {},
    });
    await endSessions(
      ctx,
      { subject: subjects[0] ?? '', userId: user.id },
      'admin',
      'admin_removed',
    );
  }
  const marks = [live, ...owed].filter((r) => r?.idp_group === 'added');
  const [subject] = subjects;
  if (marks.length === 0 || !subject)
    return { userId, platformAdmin: false, group: live ? 'external' : 'none' };
  try {
    await idpClient(ctx.env, ctx.log).setProtectedMember(
      subject,
      ROLE,
      false,
      writeCtx(ctx, actor, 'platform_admin_remove'),
    );
  } catch (error) {
    ctx.log.warn('idp.platform_admin_group_queued', {
      code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE',
      userId,
    });
    return { userId, platformAdmin: false, group: 'queued' };
  }
  for (const row of marks) if (row) await markGroup(db, row.id, 'removed');
  return { userId, platformAdmin: false, group: 'none' };
}

/** Live admins, plus accounts Polaris ID lists in the group that PassBook has no grant for (read-only dry run). */
export async function listPlatformAdmins(
  ctx: ServiceContext,
  actor: Actor,
): Promise<PlatformAdminMember[]> {
  const db = ctx.env.DB;
  const mine = await adminMembers(db);
  const items: PlatformAdminMember[] = mine.map((m) => ({
    subject: m.subject,
    userId: m.user_id,
    source: 'passbook',
    createdAt: m.created_at,
    pending: false,
  }));
  if (!idpConfigured(ctx.env)) return items;
  try {
    const snap = await idpClient(ctx.env, ctx.log).snapshot({
      ...writeCtx(ctx, actor, 'platform_admin_read'),
      dryRun: true,
    });
    const known = new Set(mine.map((m) => m.subject));
    for (const m of snap.roles[ROLE]?.members ?? [])
      if (!known.has(m.subject))
        items.push({
          subject: m.subject,
          userId: (await identityOfSubject(db, m.subject))?.user_id ?? null,
          source: 'polaris_id',
          createdAt: null,
          pending: false,
        });
  } catch (error) {
    ctx.log.warn('idp.platform_admin_snapshot', { code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE' });
  }
  return items;
}
