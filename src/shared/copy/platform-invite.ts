import { INVITE_EMAIL, invitedBy, rolesPhrase } from './invite.ts';

/** What a platform invitation grants, for its email. */
export interface PlatformInviteItems {
  developer: boolean;
  support: boolean;
  personal: boolean;
  /** Polaris ID groups chosen. */
  groups: number;
  org: { mode: 'existing' | 'new'; name: string; roles: readonly string[] } | null;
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
    ...(i.org
      ? [
          i.org.mode === 'new'
            ? `A new organization: ${i.org.name}`
            : `${i.org.name} as ${rolesPhrase(i.org.roles)}`,
        ]
      : []),
    ...(i.groups > 0 ? ['Polaris ID access'] : []),
  ],
  ...INVITE_EMAIL,
} as const;

/** Errors of sending and resending a platform invitation: what happened and what to do. */
export const PROVISION_COPY = {
  rate: 'Too many invitations. Try again later.',
  slugTaken: 'That slug is taken. Choose another.',
  orgNotFound: 'Organization not found.',
  sendFailed: 'Unable to deliver the invitation. Try again.',
} as const;
