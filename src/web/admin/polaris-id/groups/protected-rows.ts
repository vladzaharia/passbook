import type { Group } from '@/shared/contracts/idp-access.ts';
import { GROUPS_TAB as T } from '@/shared/copy/idp-page.ts';

/** A role group, or one of the two the binding never lists (read-only, named in settings). */
export type Row =
  | { protected: false; group: Group }
  | { protected: true; label: string; name: string };

/** Platform admin and Users: named by the sign-in settings, set in Polaris ID, never written here. */
export function protectedRows(
  oidc: { platformAdminGroup: string[]; userGroup: string[] } | undefined,
): Row[] {
  if (!oidc) return [];
  const row = (label: string, names: string[]): Row => ({
    protected: true,
    label,
    name: names.join(', ') || '—',
  });
  return [
    row(T.protectedNames.platformAdmin, oidc.platformAdminGroup),
    row(T.protectedNames.users, oidc.userGroup),
  ];
}
