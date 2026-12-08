import { notice } from './org-closed.ts';

/** To every verified address of a person when their account is first linked to an org's sign-on. */
export const orgSsoLinkedEmail = (base: string, org: string) =>
  notice(
    base,
    `You can now sign in to ${org} with its sign-on`,
    `Your account is linked to ${org}'s identity provider. If this was not you, tell an admin of ${org}.`,
    org,
    'Sign-on linked',
  );
