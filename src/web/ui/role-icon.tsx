import { ROLE_ICONS, type RoleId } from '@/generated/plan-icons.ts';
import { cn } from '@/web/lib/cn.ts';
import { useSvg } from './plan-icon.tsx';

export interface RoleIconProps {
  /** Role id: org_admin, manager, pass_operator, door, developer, platform_admin and the rest of ROLE_IDS. */
  role: RoleId;
  /** Edge length in px. */
  size?: number;
  /** Decorative unless labelled. */
  label?: string;
  className?: string;
}

/** Shown for an id the build does not know, such as a role added on the server first. */
const FALLBACK = ROLE_ICONS.personal;

/** A role's line icon in the current text colour. The svg is generated markup. */
export function RoleIcon({ role, size = 20, label, className }: RoleIconProps) {
  const known = Object.hasOwn(ROLE_ICONS, role);
  const svg = useSvg(known ? ROLE_ICONS[role] : FALLBACK);
  return (
    <span
      data-role-icon={role}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      style={{ width: size, height: size }}
      className={cn('inline-flex shrink-0 [&>svg]:size-full', className)}
    >
      {svg}
    </span>
  );
}
