import { rolesPhrase } from './invite.ts';

/** The invitation page, for member and developer invitations alike. The email says the same things in its own words. */
export const INVITATION_COPY = {
  invalid: 'This invitation is invalid or expired. Ask for a new one.',
  otherDevice: 'Open the invitation link again on this device.',
  title: (kind: 'member' | 'developer' | 'platform', orgName: string | null) =>
    kind === 'platform'
      ? 'Your invitation'
      : kind === 'developer'
        ? `Build for ${orgName}`
        : `Join ${orgName}`,
  lede: (kind: 'member' | 'developer' | 'platform', roles: readonly string[]) =>
    kind === 'platform'
      ? 'Access through Polaris ID.'
      : kind === 'developer'
        ? `Developer access with your own sandbox.${roles.length ? ` You also join as ${rolesPhrase(roles)}.` : ''}`
        : `As ${rolesPhrase(roles)}.`,
  address: (masked: string) => `For ${masked}.`,
  signInLine: 'Sign in with Polaris ID to join {org}.',
  create: 'Create a Polaris ID',
  have: 'I have a Polaris ID',
  signIn: 'Sign in with Polaris ID',
  accept: 'Accept invitation',
  otherAccount: 'Use another Polaris ID',
  accepting: 'Joining…',
  afterSetup: 'In Polaris ID, add a passkey and confirm your email. Then sign in here.',
  noAccount: 'No Polaris ID uses this address. Create one.',
  joined: (kind: 'member' | 'developer' | 'platform', orgName: string | null) =>
    kind === 'platform'
      ? 'You have access.'
      : kind === 'developer'
        ? 'You have developer access.'
        : `Joined ${orgName}`,
  openAdmin: 'Open console',
  openDevelopers: 'Open Developers',
  failed: 'Something went wrong. Try again.',
} as const;
