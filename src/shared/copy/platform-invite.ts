import { INVITE_EMAIL, invitedBy, rolesPhrase } from './invite.ts';

/** What a platform invitation grants, for its email. */
export interface PlatformInviteItems {
  developer: boolean;
  support: boolean;
  personal: boolean;
  platformAdmin?: boolean;
  /** Polaris ID groups chosen. */
  groups: number;
  org: { mode: 'existing' | 'new'; name: string; roles: readonly string[] } | null;
  /** Organizations past the first. */
  moreOrgs?: number;
}

/** The platform invitation email: what the person gets, one line each. */
export const PLATFORM_INVITE_EMAIL = {
  subject: 'You are invited to PassBook',
  title: 'Your invitation',
  greeting: (name?: string | null) => (name ? `Hi ${name},` : null),
  line: (inviter?: string | null) => `${invitedBy(inviter)} to PassBook.`,
  items: (i: PlatformInviteItems): string[] => [
    ...(i.developer ? ['Developer access'] : []),
    ...(i.support ? ['Support'] : []),
    ...(i.personal ? ['Your own organization'] : []),
    ...(i.platformAdmin ? ['Platform admin'] : []),
    ...(i.org
      ? [
          i.org.mode === 'new'
            ? `A new organization: ${i.org.name}`
            : `${i.org.name} as ${rolesPhrase(i.org.roles)}`,
        ]
      : []),
    ...(i.moreOrgs
      ? [`${i.moreOrgs} more ${i.moreOrgs === 1 ? 'organization' : 'organizations'}`]
      : []),
    ...(i.groups > 0 ? ['Polaris ID access'] : []),
  ],
  ...INVITE_EMAIL,
} as const;

/** The New user wizard: labels, and the errors of sending and resending an invitation (what happened, what to do). */
export const PROVISION_COPY = {
  title: 'New user',
  done: 'Invitation sent',
  rate: 'Too many invitations. Try again later.',
  slugTaken: 'That slug is taken. Choose another.',
  orgNotFound: 'Organization not found. Choose another.',
  orgPersonal: 'That is a personal organization. Choose another.',
  staffNotAvailable: 'Staff is not available in that organization. Turn Staff off.',
  staffAlone: 'Staff alone needs a Console level or another access. Pick one.',
  staffFull: 'That organization has no staff seat free. Turn Staff off or upgrade its plan.',
  roleNotEntitled: "A role is not in that organization's plan. Change the roles.",
  needsOrgsScope: 'Creating organizations needs the organizations permission.',
  sendFailed: 'Unable to deliver the invitation. Try again.',
  pending: 'This address already has a pending invitation.',
  pendingLink: 'View pending',
  supportAlone: 'Support needs developer access or an organization.',
  slugReserved: 'That slug is reserved. Choose another.',
  inviteEnded: 'The organization invitation ended. Send a new invitation.',
  dryRun: 'Polaris ID is in dry run.',
  unavailable: 'Polaris ID is not reachable. Try again.',
  person: 'Sign in with Polaris ID as a person to send invitations.',
  stepUp: { label: 'Sending the invitation', retry: 'Send invitation' },
  couldNotSend: 'Could not send',
  email: 'Enter a valid email address.',
  expires: '7 days',
  steps: { person: 'Person', access: 'Access', org: 'Organizations', review: 'Review' },
  headings: { person: 'Who', access: 'Access', org: 'Organizations' },
  org: { existing: 'Existing', new: 'New' },
  roles: {
    group: 'Works in',
    adminGroup: 'Platform',
    platformAdmin: {
      name: 'Platform Admin',
      meaning: 'Every role, in every organization',
      tag: 'Selects the others',
    },
    staff: {
      name: 'Staff',
      meaning: 'Scans at the door of an organization',
      tag: 'Needs an organization',
    },
    developer: {
      name: 'Developer Access',
      meaning: 'Developers and Workbench, with a Test sandbox',
    },
    console: {
      name: 'Console Access',
      meaning: 'The console for an organization',
      tag: 'Needs an organization',
    },
    personal: { name: 'Personal', meaning: 'Their own personal organization' },
  },
  noRole: 'Choose a role.',
  wait: 'Still loading. Try again in a moment.',
  required: 'Required.',
  slugFormat: 'Use 2 to 64 lowercase letters, digits or hyphens.',
  chooseOrg: 'Choose an organization.',
  orgTwice: 'An organization is listed twice.',
  seats: (used: number, limit: number, plan: string) =>
    `${used} of ${limit} console users \u00b7 ${plan}`,
  seatsFull: 'No console seats left.',
  staffSeats: (used: number, limit: number, plan: string) =>
    `${used} of ${limit} staff \u00b7 ${plan}`,
  staffSeatsFull: 'No staff seats left.',
  staffLink: 'Also scan staff here',
  addOrg: 'Add organization',
  removeOrg: 'Remove organization',
  orgN: (n: number) => `Organization ${n}`,
  upgrade: 'Upgrade',
  newAdmin: 'Organization admin',
  orgLabel: 'Organization',
  compare: 'Compare plans',
  pendingTab: 'Pending',
  states: { pending: 'Pending', accepted: 'Accepted', expired: 'Expired', revoked: 'Revoked' },
  revoke: {
    title: (who: string) => `Revoke the invitation for ${who}?`,
    confirm: 'Revoke',
    description: 'The link stops working at once.',
  },
  resent: 'Invitation resent',
  revoked: 'Invitation revoked',
} as const;
