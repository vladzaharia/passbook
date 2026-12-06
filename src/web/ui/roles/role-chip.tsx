import type { OrgRole } from '@/shared/contracts/org-membership.ts';
import { ROLE_LABELS } from '@/shared/copy/org-roles.ts';
import { cn } from '@/web/lib/cn.ts';
import { Badge } from '../badge.tsx';
import { RoleIcon } from '../role-icon.tsx';
import { addOnsOf, levelOf } from './role-set.ts';

/** One role: its icon and name. */
export function RoleChip({ value, className }: { value: OrgRole; className?: string }) {
  return (
    <Badge data-role-chip={value} className={className}>
      <RoleIcon id={value} size={14} />
      {ROLE_LABELS[value]}
    </Badge>
  );
}

export interface RoleSummaryProps {
  roles: readonly OrgRole[];
  /** Add-on icons shown before `+N`. */
  maxAddOns?: number;
  className?: string;
}

/** A member's roles in one line: the level chip, an icon per add-on, `+N` for the rest. */
export function RoleSummary({ roles, maxAddOns = 3, className }: RoleSummaryProps) {
  const level = levelOf(roles);
  const addOns = addOnsOf(roles);
  const shown = addOns.slice(0, maxAddOns);
  const hidden = addOns.slice(shown.length);
  const more = hidden.length;
  const hiddenNames = hidden.map((r) => ROLE_LABELS[r]).join(', ');
  return (
    <span className={cn('inline-flex min-w-0 flex-nowrap items-center gap-1.5', className)}>
      {level ? <RoleChip value={level} /> : null}
      {shown.map((role) => (
        <span
          key={role}
          title={ROLE_LABELS[role]}
          className="inline-flex size-6 items-center justify-center rounded-full border border-border bg-state-hover-tint text-fg-muted"
        >
          <RoleIcon id={role} size={14} label={ROLE_LABELS[role]} />
        </span>
      ))}
      {more > 0 ? (
        <span
          role="img"
          title={hiddenNames}
          aria-label={`${more} more: ${hiddenNames}`}
          className="text-xs font-medium text-fg-muted"
        >
          +{more}
        </span>
      ) : null}
      {roles.length === 0 ? <span className="text-xs text-fg-muted">None</span> : null}
    </span>
  );
}
