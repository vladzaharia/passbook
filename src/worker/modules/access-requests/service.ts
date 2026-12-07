import type { z } from 'zod';
import type {
  AccessRequestDetail,
  ListAccessRequestsQuerySchema,
} from '../../../shared/contracts/access-requests.ts';
import { strictEmail } from '../../../shared/email.ts';
import { accessRequestDeclinedEmail } from '../../email/access-request-declined.ts';
import type { Actor } from '../../platform/actor.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer, type Mailer } from '../delivery/mailer.ts';
import { auditActorOf } from '../idp/actor.ts';
import { decodeCursor, encodeCursor, toDetail, toSummary } from './dto.ts';
import { exists, notDeclined, notFound, notPending } from './errors.ts';
import { flagsOf } from './flags.ts';
import {
  countPending,
  declineRow,
  deleteRow,
  listRequests as listRows,
  reopenRow,
  requestById,
  setDeclineMail,
} from './repo.ts';
import { linkedInvitations } from './repo-links.ts';

type ListQuery = z.infer<typeof ListAccessRequestsQuerySchema>;

const entry = (actor: Actor, action: string, id: string, detail?: Record<string, unknown>) => ({
  ...auditActorOf(actor),
  action,
  targetType: 'access_request',
  targetId: id,
  detail: detail ?? null,
});

export async function listRequests(ctx: ServiceContext, query: ListQuery) {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const after = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !after)
    throw new ValidationError('That page link is not valid.', [
      { path: 'cursor', message: 'That page link is not valid.' },
    ]);
  const rows = await listRows(db, {
    state: query.state,
    q: query.q,
    after: after ?? undefined,
    limit: query.limit + 1,
    now,
  });
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toSummary),
    nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
    pending: await countPending(db, now),
  };
}

async function detailOf(ctx: ServiceContext, id: string): Promise<AccessRequestDetail> {
  const now = ctx.clock.now();
  const row = await requestById(ctx.env.DB, id, now);
  if (!row) throw notFound();
  const [invitations, flags] = await Promise.all([
    linkedInvitations(ctx.env.DB, id, now),
    flagsOf(ctx, row),
  ]);
  return toDetail(row, invitations, flags);
}

export const getRequest = detailOf;

export async function declineRequest(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
  input: { email: boolean },
  mailer?: Mailer,
): Promise<AccessRequestDetail> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const changes = await declineRow(
    db,
    ctx,
    id,
    now,
    entry(actor, 'access_request.decline', id, { emailed: input.email }),
  );
  if (changes === 0) throw (await requestById(db, id, now)) ? notPending() : notFound();
  ctx.log.info('access.declined', { code: 'ACCESS_REQUEST_DECLINED', requestId: id });
  if (input.email) {
    const row = await requestById(db, id, now);
    const to = row ? strictEmail(row.email) : null;
    let outcome: 'sent' | 'failed' = 'sent';
    try {
      if (!to) throw new Error('no address');
      const mail = accessRequestDeclinedEmail();
      await (mailer ?? createEmailBindingMailer(ctx.env)).send({
        to,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
      });
    } catch {
      outcome = 'failed';
      ctx.log.warn('access.decline_mail_failed', {
        code: 'ACCESS_DECLINE_MAIL_FAILED',
        requestId: id,
      });
    }
    await setDeclineMail(db, id, outcome, ctx.clock.now());
  }
  return detailOf(ctx, id);
}

export async function reopenRequest(
  ctx: ServiceContext,
  actor: Actor,
  id: string,
): Promise<AccessRequestDetail> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const res = await reopenRow(db, ctx, id, now, entry(actor, 'access_request.reopen', id));
  if (res.clash) throw exists();
  if (res.changes === 0) {
    throw (await requestById(db, id, now)) ? notDeclined() : notFound();
  }
  ctx.log.info('access.reopened', { code: 'ACCESS_REQUEST_REOPENED', requestId: id });
  return detailOf(ctx, id);
}

export async function deleteRequest(ctx: ServiceContext, actor: Actor, id: string): Promise<void> {
  const changes = await deleteRow(ctx.env.DB, ctx, id, entry(actor, 'access_request.delete', id));
  if (changes === 0) throw notFound();
  ctx.log.info('access.deleted', { code: 'ACCESS_REQUEST_DELETED', requestId: id });
}
