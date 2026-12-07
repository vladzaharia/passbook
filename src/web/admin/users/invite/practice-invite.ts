import type { Mode } from '../../../../shared/contracts/common.ts';
import { COPY } from '../../../../shared/tours/lessons/invite-a-member/copy.ts';
import { ApiError } from '../../../lib/errors.ts';
import type { EmailChip } from '../../orgs/invite-emails.ts';

/** The lesson that runs the invite wizard in practice. */
export const PRACTICE_INVITE_LESSON = 'invite-a-member';

/** The practice address, as a chip. */
export const practiceChips = (): EmailChip[] => [{ email: COPY.email, valid: true }];

/** Why the people cannot be sent while practising: exactly the one practice address, nobody else. */
export function practiceEmailError(
  chips: readonly EmailChip[],
  mode: Mode = 'test',
): string | undefined {
  if (mode !== 'test') return COPY.invite.needsTest;
  return chips.length === 1 && chips[0]?.email === COPY.email ? undefined : COPY.invite.onlyOne;
}

/** What a refused practice send means for the learner: an earlier practice run still holds the address. */
export const practiceSendError = (cause: unknown): string | undefined =>
  cause instanceof ApiError && cause.code === 'INVITATION_PENDING'
    ? COPY.invite.pending
    : undefined;
