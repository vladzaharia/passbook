import type { Group } from '@/shared/contracts/idp-access.ts';
import { GROUPS_TAB as T } from '@/shared/copy/idp-page.ts';

/** Anchor ids of the two member cards below the table. */
export const PROTECTED_ANCHORS = { admins: 'platform-admins', users: 'users-group' } as const;

/** A role group, or one of the two the binding never lists as a role: managed by the cards below the table. */
export type Row =
  | { protected: false; group: Group }
  | { protected: true; label: string; name: string; anchor: string; kind: 'admins' | 'users' };

/** Platform admin and Users: named by the sign-in settings, members managed in the cards below. */
export function protectedRows(
  oidc: { platformAdminGroup: string[]; userGroup: string[] } | undefined,
): Row[] {
  if (!oidc) return [];
  const row = (kind: 'admins' | 'users', label: string, names: string[]): Row => ({
    protected: true,
    label,
    name: names.join(', ') || '—',
    anchor: PROTECTED_ANCHORS[kind],
    kind,
  });
  return [
    row('admins', T.protectedNames.platformAdmin, oidc.platformAdminGroup),
    row('users', T.protectedNames.users, oidc.userGroup),
  ];
}
