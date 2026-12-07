import { notice } from './org-closed.ts';

/** To every org admin when the team sync token is made or revoked. Never carries the token. */
export const orgScimTokenEmail = (base: string, org: string, change: 'made' | 'revoked') =>
  notice(
    base,
    `Team sync token ${change} for ${org}`,
    change === 'made'
      ? `A new team sync token was made for ${org}. The previous one stopped working. If this was not you, revoke it in the Console.`
      : `The team sync token for ${org} was revoked. Your directory can no longer push changes until you make a new one.`,
    org,
    `Team sync token ${change}`,
  );
