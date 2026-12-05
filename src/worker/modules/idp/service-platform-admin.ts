import type { PlatformAdminResult } from '../../../shared/contracts/idp-access.ts';
import { PLATFORM_ADMIN_COPY as COPY } from '../../../shared/copy/platform-admin.ts';
import { platformAdminGrantedEmail } from '../../email/platform-admin-granted.ts';
import { platformAdminRevokedEmail } from '../../email/platform-admin-revoked.ts';
import type { Actor } from '../../platform/actor.ts';
import { bump } from '../../platform/counters.ts';
import { batch } from '../../platform/db.ts';
import { baseUrl } from '../../platform/env.ts';
import { AppError, ConflictError, UnavailableError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { recordAudit } from '../audit/service.ts';
import { configuredNames } from '../auth/service.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { requireUser } from '../users/service.ts';
import { auditActorOf, bindingActorOf, byUserOf } from './actor.ts';
import { idpClient } from './client.ts';
import { endSessions } from './effects.ts';
import { idpCodeOf } from './errors.ts';
import { needBinding } from './ops-start.ts';
import { revokeAdmin } from './repo-admin-revoke.ts';
import {
  adminEmails,
  insertAdminGrantStmt,
  liveAdminGrant,
  markGroup,
  namesAdmin,
  owedGroupRemoval,
  signedInSubjects,
} from './repo-platform-admin.ts';

const ROLE = 'platform_admin';
const refused = (message: string, code: string) => new ConflictError(message, code);

export const writeCtx = (ctx: ServiceContext, actor: Actor, reason: string) => ({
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

/** Everyone who must hear of a change: every live admin, and `also` (the one just removed). */
async function mailAdmins(
  ctx: ServiceContext,
  mail: ReturnType<typeof platformAdminGrantedEmail>,
  also: string[] = [],
): Promise<void> {
  const mailer = createEmailBindingMailer(ctx.env);
  let failed = 0;
  for (const to of new Set([...(await adminEmails(ctx.env.DB)), ...also])) {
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

/** The email of the person acting, for the notices. */
async function emailOfActor(ctx: ServiceContext, actor: Actor): Promise<string> {
  return (await requireUser(ctx, await byUserOf(ctx.env.DB, actor))).primary_email;
}

const REVOKES_PER_HOUR = 3;
const HOUR = 3_600_000;

/** At most 3 removals an hour per caller, so one hijacked session cannot strip every admin. */
async function limitRevokes(ctx: ServiceContext, actor: Actor): Promise<void> {
  const now = ctx.clock.now();
  const window = Math.floor(now / HOUR) * HOUR;
  const used = await bump(ctx.env.DB, `idp.admin_revoke:${actor.actorId}`, window);
  if (used <= REVOKES_PER_HOUR) return;
  throw new AppError('IDP_ADMIN_REVOKE_LIMIT', 429, COPY.revokeLimit, {
    headers: { 'retry-after': String(Math.max(Math.ceil((window + HOUR - now) / 1000), 1)) },
  });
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
  const live = await liveAdminGrant(db, userId);
  let confirm = false;
  if (mode === 'auto') {
    if (!live && (await owedGroupRemoval(db, userId)).length > 0)
      throw refused(COPY.pendingRemoval, 'IDP_ADMIN_PENDING_REMOVAL');
    const listed = await inGroup(ctx, actor, subject);
    if (listed === null)
      throw new UnavailableError(
        'Polaris ID cannot be read. Try again shortly.',
        'IDP_UNAVAILABLE',
      );
    confirm = listed;
  }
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
    await mailAdmins(
      ctx,
      platformAdminGrantedEmail(
        baseUrl(ctx.env),
        user.primary_email,
        await emailOfActor(ctx, actor),
      ),
    );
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
  // A dry run changed nothing: no mark, and the group is still owed.
  if (result.dryRun) return { userId, platformAdmin: true, group: 'queued' };
  if (result.result === 'added' && row) {
    await markGroup(db, row.id, 'added');
    return { userId, platformAdmin: true, group: 'in' };
  }
  return { userId, platformAdmin: true, group: result.result === 'already' ? 'external' : 'in' };
}

/**
 * Ends a platform admin. The grant and the person's admin sessions end first, whatever Polaris ID answers; the
 * group removal follows, and a failed one stays owed (`queued`) for the drain to retry. A membership PassBook did
 * not add is left alone, unless `external` (design 5's override: an admin seeded at launch, or added in Polaris ID).
 */
export async function removePlatformAdmin(
  ctx: ServiceContext,
  actor: Actor,
  userId: string,
  opts: { external?: boolean } = {},
): Promise<PlatformAdminResult> {
  const db = ctx.env.DB;
  if (actor.userId === userId) throw refused(COPY.self, 'IDP_ADMIN_SELF');
  const user = await requireUser(ctx, userId);
  const subjects = (await signedInSubjects(db, userId)).map((a) => a.subject);
  const pinned = configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_SUBJECTS');
  if (subjects.some((s) => pinned.includes(s))) throw refused(COPY.pinned, 'IDP_ADMIN_PINNED');
  const live = await liveAdminGrant(db, userId);
  const owed = await owedGroupRemoval(db, userId);
  const external = opts.external === true;
  // A repeat after a failed drop: no grant is left, but the sign-in roles still name admin.
  const residue = !live && (await namesAdmin(db, userId));
  if (!live && owed.length === 0 && !external && !residue) {
    // A crash between an earlier commit and its endSessions leaves live admin sessions: end them again.
    await endSessions(
      ctx,
      { subject: subjects[0] ?? '', userId: user.id },
      'admin',
      'admin_removed',
    );
    return { userId, platformAdmin: false, group: 'none' };
  }
  if (live) await limitRevokes(ctx, actor);
  // The revoke, its audit row and the role drop are one commit; a retry with no grant left repeats the drop.
  const { ended } =
    live || external || residue
      ? await revokeAdmin(
          ctx,
          { who: actor },
          {
            userId,
            by: await byUserOf(db, actor),
            unlessLast: true,
            audit: {
              ...auditActorOf(actor),
              action: 'idp.platform_admin_revoke',
              targetType: 'user',
              targetId: userId,
              detail: {},
            },
          },
        )
      : { ended: false };
  if (live && !ended && (await liveAdminGrant(db, userId)))
    throw refused(COPY.last, 'IDP_ADMIN_LAST');
  // Before anything that can throw: the sessions and keys the admin role gave end whatever follows.
  await endSessions(ctx, { subject: subjects[0] ?? '', userId: user.id }, 'admin', 'admin_removed');
  if (ended)
    await mailAdmins(
      ctx,
      platformAdminRevokedEmail(
        baseUrl(ctx.env),
        user.primary_email,
        await emailOfActor(ctx, actor),
      ),
      user.primary_email.endsWith('.invalid') ? [] : [user.primary_email],
    );
  const [subject] = subjects;
  // An external removal that cannot finish stays owed on the ended grant, so the drain retries it.
  if (external && live && ended && live.idp_group !== 'added')
    await markGroup(db, live.id, 'added');
  const marks = [live, ...owed].filter((r) => r && (external || r.idp_group === 'added'));
  if (!subject || (!external && marks.length === 0))
    return { userId, platformAdmin: false, group: live ? 'external' : 'none' };
  try {
    const result = await idpClient(ctx.env, ctx.log).setProtectedMember(
      subject,
      ROLE,
      false,
      writeCtx(ctx, actor, external ? 'remove_external' : 'platform_admin_remove'),
    );
    if (result.dryRun) return { userId, platformAdmin: false, group: 'queued' };
    if (external && result.result === 'removed')
      await recordAudit(ctx, {
        ...auditActorOf(actor),
        action: 'idp.remove_external',
        targetType: 'user',
        targetId: userId,
        detail: { role: ROLE },
      });
  } catch (error) {
    ctx.log.warn('idp.platform_admin_group_queued', {
      code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE',
      userId,
    });
    return { userId, platformAdmin: false, group: 'queued' };
  }
  for (const row of marks)
    if (row && row.idp_group !== null) await markGroup(db, row.id, 'removed');
  if (live && external && !live.idp_group) await markGroup(db, live.id, 'removed');
  return { userId, platformAdmin: false, group: 'none' };
}
