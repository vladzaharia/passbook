import { guestCodeOfValue } from './guest-code-mark.ts';

type PassLike = { id: string; orgId: string; personalization: Record<string, unknown> };

/** The code a pass shows: its stored mark, derived again. */
export const shownGuestCode = (env: object, pass: PassLike, field = 'memberNo') =>
  guestCodeOfValue(env, pass, String(pass.personalization[field]));
