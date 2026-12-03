import { configuredNames } from '../auth/service.ts';
import type { GroupPlanRow, PlaceCtx, SetupCtx } from './types.ts';

/** The sign-in variable that grants each renamable role. The admin group carries console. */
const SIGN_IN_VAR: Record<string, string> = {
  platform_admin: 'OIDC_PLATFORM_ADMIN_GROUP',
  console: 'OIDC_ADMIN_GROUP',
  users: 'OIDC_USER_GROUP',
};

/**
 * Roles with a planned rename whose sign-in variable lacks the old or the new name. Renaming then would drop
 * everyone in the group out of their role at the next sign-in, so Set up refuses it.
 */
export function unsignedRenames(env: object, plan: readonly GroupPlanRow[] | undefined): string[] {
  return (plan ?? [])
    .filter((p) => p.action === 'rename')
    .filter((p) => {
      const names = configuredNames(env, SIGN_IN_VAR[p.role] ?? '');
      return !p.from || !names.includes(p.from) || !names.includes(p.name);
    })
    .map((p) => p.role);
}

/** A rename needs a signed-in person (already stepped up by the route); a Platform key never sends the flag. */
export const placeCtx = (ctx: SetupCtx, byPerson: boolean): PlaceCtx =>
  byPerson ? { ...ctx, rename: true } : ctx;

/** True when a Platform key run would have to leave the groups step to a person. */
export const needsPersonForRename = (plan: readonly GroupPlanRow[] | undefined): boolean =>
  (plan ?? []).some((p) => p.action === 'rename');
