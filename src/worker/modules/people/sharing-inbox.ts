import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { ProfileSharingItem } from '../../../shared/contracts/profile-sharing-inbox.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileDecisionNotice, profileNoticeDigest } from './decision.ts';
import { receiptOfferPolicy } from './first-use.ts';
import { profileEnabled, promptOrganizations } from './profile-rollout.ts';
import { decisionRequest } from './repo-decision-read.ts';
import { activeDelegations } from './repo-delegation.ts';
import { pendingVisitReceipt } from './repo-first-use.ts';
import { sharingRows } from './repo-sharing-inbox.ts';

export async function profileSharingInbox(
  ctx: ServiceContext,
  session: SessionAuth,
  query: { cursor?: string | undefined; passId?: string | undefined; limit: number },
) {
  const prompts = promptOrganizations(ctx);
  const rows = await sharingRows(ctx.env.DB, session, ctx.clock.now(), query, prompts);
  const items = rows.slice(0, query.limit).map(sharingItem);
  return {
    items,
    nextCursor: rows.length > query.limit ? (items.at(-1)?.requestId ?? null) : null,
  };
}

function sharingItem({
  termsJson,
  required,
  delegation,
  allowBy: _allow,
  declineBy: _decline,
  ...row
}: Awaited<ReturnType<typeof sharingRows>>[number]) {
  return {
    ...row,
    ...(delegation ? { delegation } : {}),
    required: !!required,
    policy: ProfileSharingPolicySchema.parse(JSON.parse(termsJson)),
  };
}

export async function reviewVisitReceipt(
  ctx: ServiceContext,
  session: SessionAuth,
  locator: string,
): Promise<ProfileSharingItem> {
  const row = await pendingVisitReceipt(ctx, session, locator);
  if (!row) throw new NotFoundError();
  const { orgId, sessionId, requestId, passId, templateName, termsJson } = row;
  const policy = receiptOfferPolicy(ctx, termsJson);
  if (
    !policy ||
    !profileEnabled(ctx, 'prompts', 'test', { orgId, sessionId }) ||
    !profileEnabled(ctx, 'delivery', 'test', { orgId, sessionId })
  )
    throw new NotFoundError();
  return {
    requestId,
    passId,
    templateName,
    policy,
    state: 'pending',
    required: false,
    askAt: 'first_scan',
  };
}

export async function reviewSharingRequest(
  ctx: ServiceContext,
  session: SessionAuth,
  requestId: string,
) {
  const [row] = await sharingRows(
    ctx.env.DB,
    session,
    ctx.clock.now(),
    { previewId: requestId, limit: 1 },
    promptOrganizations(ctx),
  );
  if (row?.delegation === 'preview') {
    const item = { ...sharingItem(row), delegation: 'preview' as const };
    if (!['upcoming', 'pending'].includes(row.state)) return item;
    const actions = [
      ...(row.allowBy ? [{ operation: 'accept' as const, delegationId: row.allowBy }] : []),
      ...(row.declineBy ? [{ operation: 'decline' as const, delegationId: row.declineBy }] : []),
    ];
    const choice = actions[0];
    if (!choice) return item;
    const request = await decisionRequest(ctx.env.DB, session, ctx.clock.now(), requestId, false, {
      id: choice.delegationId,
      operation: choice.operation,
    });
    if (!request || request.state !== row.state) throw new NotFoundError();
    return {
      ...item,
      decision: {
        actions,
        revision: request.revision,
        noticeDigest: await profileNoticeDigest(request),
      },
    };
  }
  const notice = await profileDecisionNotice(ctx, session, requestId);
  const delegations = await activeDelegations(ctx, session, requestId);
  return { ...notice, ...(delegations.length ? { delegations } : {}) };
}
