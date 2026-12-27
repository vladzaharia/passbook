import { ProfileSharingPolicySchema } from '../../../shared/contracts/profile-sharing.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { promptOrganizations } from './profile-rollout.ts';
import { sharingRows } from './repo-sharing-inbox.ts';

export async function profileSharingInbox(
  ctx: ServiceContext,
  session: SessionAuth,
  query: { cursor?: string | undefined; passId?: string | undefined; limit: number },
) {
  const prompts = promptOrganizations(ctx);
  const rows = await sharingRows(ctx.env.DB, session, ctx.clock.now(), query, prompts);
  const items = rows.slice(0, query.limit).map(({ termsJson, required, ...row }) => ({
    ...row,
    required: !!required,
    policy: ProfileSharingPolicySchema.parse(JSON.parse(termsJson)),
  }));
  return {
    items,
    nextCursor: rows.length > query.limit ? (items.at(-1)?.requestId ?? null) : null,
  };
}
