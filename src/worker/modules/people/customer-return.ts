import type { CustomerChoice } from '../../../shared/contracts/profile-customer.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { profileEnabled } from './profile-rollout.ts';
import { privateReturn } from './repo-customer-return.ts';

export async function visitNotice(ctx: ServiceContext, session: SessionAuth, locator: string) {
  const row = await privateReturn(ctx.env.DB, session, await sha256Hex(locator), ctx.clock.now());
  if (!row || row.decided || !profileEnabled(ctx, 'prompts', 'test', row))
    throw new NotFoundError();
  const notice = await profileDecisionNotice(ctx, session, row.requestId);
  if (
    notice.revision !== row.revision ||
    notice.deskRequired ||
    !notice.required ||
    !['pending', 'upcoming'].includes(notice.state)
  )
    throw new NotFoundError();
  return {
    notice,
    passId: row.passId,
    templateName: row.templateName,
    device: row.device,
    ...(row.lobby ? { staffedDesk: true as const } : {}),
    site: row.site,
    expiresAt: row.expiresAt,
  };
}

export async function visitChoice(
  ctx: ServiceContext,
  session: SessionAuth,
  choice: CustomerChoice,
  key: string | undefined,
) {
  const { locator, staffedDesk, ...input } = choice;
  const row = await privateReturn(ctx.env.DB, session, await sha256Hex(locator), ctx.clock.now());
  if (
    !row ||
    Boolean(row.lobby) !== Boolean(staffedDesk) ||
    row.revision !== input.expectedRevision
  )
    throw new NotFoundError();
  if (input.operation === 'accept' && !row.decided && !profileEnabled(ctx, 'prompts', 'test', row))
    throw new NotFoundError();
  try {
    return await decideProfileRequest(ctx, session, row.requestId, input, key, row.attemptId);
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'trigger') throw new NotFoundError();
    throw error;
  }
}
