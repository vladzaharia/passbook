import { isExampleAddress } from '../../../shared/email.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { invitationForPractice, pendingInvitationsBy } from './repo-practice-invitations.ts';

export type { PracticeInvitationRow } from './repo-practice-invitations.ts';

/** One invitation as the practice kind sees it (address, state, who sent it); the caller checks the mode. */
export const practiceInvitationOf = (ctx: ServiceContext, orgId: string, id: string) =>
  invitationForPractice(ctx.env.DB, orgId, id);

/** The ids of pending example.com invitations this person sent since `since`: the ones a lesson may have left. */
export async function examplePendingBy(
  ctx: ServiceContext,
  orgId: string,
  userId: string,
  since: number,
): Promise<string[]> {
  const rows = await pendingInvitationsBy(ctx.env.DB, orgId, userId, since);
  return rows.filter((r) => isExampleAddress(r.email)).map((r) => r.id);
}
