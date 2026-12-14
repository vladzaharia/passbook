import { ROLE_LABELS } from '../../../copy/org-roles.ts';

/** Words of the invite-a-member lesson; the role names come from the shared role copy. */
export const COPY = {
  title: 'Invite a member',
  area: 'Members',
  email: 'colleague@example.com',
  invite: {
    chapter: 'Invite someone',
    result: 'A practice invitation to colleague@example.com, revoked when you Discard.',
    openTitle: 'Invite member',
    openBody: 'Press Invite member on Members.',
    emailTitle: 'Who',
    emailBody: 'colleague@example.com is filled in. Press Next.',
    emailHint: 'Practice invitations go only to colleague@example.com and send no email.',
    needsTest: 'Practice sends only in Test. Switch to Test.',
    onlyOne: 'Practice sends only to colleague@example.com.',
    pending:
      'This address already has a pending invitation. Discard the earlier practice run, then try again.',
    roleTitle: 'Pick a role',
    roleBody: `Tick ${ROLE_LABELS.pass_operator}: it issues and manages passes.`,
    addTitle: 'Roles add up',
    addBody: `Tick more to combine them. ${ROLE_LABELS.org_admin} covers every role; ${ROLE_LABELS.read_only} stands alone.`,
    toReviewTitle: 'On to review',
    toReviewBody: 'Press Next.',
    reviewTitle: 'Review',
    reviewBody: 'Press Send invitation. Nothing is emailed: the practice address is example.com.',
  },
} as const;
