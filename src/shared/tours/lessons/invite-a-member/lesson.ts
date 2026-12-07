import { defineLesson } from '../../lesson-types.ts';
import { COPY } from './copy.ts';

const { invite } = COPY;

/**
 * The one invitation goes to colleague@example.com. The server marks and revokes only an example.com
 * invitation made in Test mode by the learner, and never mails one, so Discard leaves nothing.
 */
export const lesson = defineLesson({
  id: 'invite-a-member',
  version: 1,
  title: COPY.title,
  area: COPY.area,
  minutes: 4,
  scope: 'org',
  paths: ['set-up-your-organization'],
  routes: ['/admin/o/$orgId/members/'],
  needs: { caps: ['org:manage', 'members:manage'] },
  chapters: [
    {
      title: invite.chapter,
      result: invite.result,
      minutes: 4,
      steps: [
        {
          kind: 'do',
          title: invite.openTitle,
          body: invite.openBody,
          target: 'mb-invite',
          in: 'page',
          check: { open: 'dialog', target: 'mb-email' },
        },
        {
          kind: 'do',
          title: invite.emailTitle,
          body: invite.emailBody,
          target: 'mb-email',
          in: 'wizard',
          hint: invite.emailHint,
          check: {
            any: [
              { field: 'mb-email', matches: '^colleague@example\\.com$' },
              { open: 'dialog', target: 'mb-role' },
            ],
          },
        },
        {
          kind: 'do',
          title: invite.toAccessTitle,
          body: invite.toAccessBody,
          target: 'mb-email',
          in: 'wizard',
          check: { open: 'dialog', target: 'mb-role' },
        },
        {
          kind: 'do',
          title: invite.roleTitle,
          body: invite.roleBody,
          target: 'mb-role',
          in: 'wizard',
          check: { clicked: 'mb-role' },
        },
        {
          kind: 'point',
          title: invite.addTitle,
          body: invite.addBody,
          target: 'mb-role',
          in: 'wizard',
          check: { next: true },
        },
        {
          kind: 'do',
          title: invite.toReviewTitle,
          body: invite.toReviewBody,
          target: 'mb-role',
          in: 'wizard',
          check: { open: 'dialog', target: 'mb-review' },
        },
        {
          kind: 'do',
          title: invite.reviewTitle,
          body: invite.reviewBody,
          target: 'mb-review',
          in: 'wizard',
          check: {
            entity: 'invite',
            where: { email: COPY.email },
            mark: 'invite',
          },
        },
      ],
    },
  ],
});
