import { OrgInvitationListSchema } from '../../../../shared/contracts/org-membership.ts';
import { api } from '../../../lib/api.ts';
import { createAdapter } from '../adapter.ts';

const CLOCK_SKEW_MS = 60_000;
let since = 0;
/** Invitations made before the lesson started are not its own; a resumed lesson admits all (the server still checks). */
export const startInvites = (resume: boolean | undefined) => {
  since = resume ? 0 : Date.now() - CLOCK_SKEW_MS;
};

/** Pending invitations to the organization, made since the lesson started. */
export const adapter = createAdapter({
  kind: 'invite',
  roots: [['org-access']],
  accept: (key) => key.at(-1) === 'invitations',
  rowOk: (row) => !row.revokedAt && !row.acceptedAt && Number(row.createdAt) >= since,
  fetch: ({ orgId }, signal) =>
    api.get(`/api/v1/orgs/${encodeURIComponent(orgId)}/invitations`, OrgInvitationListSchema, {
      signal,
    }),
});
