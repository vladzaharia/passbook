import {
  LayoutDashboard,
  type LucideIcon,
  ScanLine,
  ShieldCheck,
  SquareTerminal,
  UserRound,
} from 'lucide-react';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';

export type RoleKey = 'platformAdmin' | 'developer' | 'console' | 'staff' | 'personal';

export interface RoleDef {
  key: RoleKey;
  name: string;
  meaning: string;
  icon: LucideIcon;
  /** Shown on the row: what else the role needs. */
  tag?: string;
}

export interface RoleGroup {
  label: string;
  roles: readonly RoleDef[];
}

/** The role rows by group. A new role is one entry here and one field in the draft's `roles`. */
export const ROLE_GROUPS: readonly RoleGroup[] = [
  {
    label: COPY.roles.adminGroup,
    roles: [{ key: 'platformAdmin', icon: ShieldCheck, ...COPY.roles.platformAdmin }],
  },
  {
    label: COPY.roles.group,
    roles: [
      { key: 'developer', icon: SquareTerminal, ...COPY.roles.developer },
      { key: 'console', icon: LayoutDashboard, ...COPY.roles.console },
      { key: 'staff', icon: ScanLine, ...COPY.roles.staff },
      { key: 'personal', icon: UserRound, ...COPY.roles.personal },
    ],
  },
];

export const ALL_ROLES: readonly RoleDef[] = ROLE_GROUPS.flatMap((g) => g.roles);

/** Roles Platform Admin selects (and holds locked). */
export const ADMIN_SELECTS: readonly RoleKey[] = ['developer', 'console', 'staff'];
