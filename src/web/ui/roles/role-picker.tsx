import { Link } from '@tanstack/react-router';
import type { OrgRole } from '@/shared/contracts/org-membership.ts';
import { ORG_ADD_ONS, ORG_LEVELS } from '@/shared/contracts/org-membership.ts';
import type { OrgRoleCatalog, OrgRoleInfo } from '@/shared/contracts/org-roles.ts';
import { cn } from '@/web/lib/cn.ts';
import { Checkbox } from '../checkbox.tsx';
import { PlanIcon } from '../plan-icon.tsx';
import { RoleIcon } from '../role-icon.tsx';
import { exclusiveOf, fallbackInfo, toggleRole } from './role-set.ts';

export interface RolePickerProps {
  roles: readonly OrgRole[];
  onChange: (roles: OrgRole[]) => void;
  error?: string | undefined;
  idPrefix?: string;
  /** What the org's plan allows (`useOrgRoleCatalog`); absent, every role is open. */
  catalog?: OrgRoleCatalog | undefined;
  /** The Plan page, linked as Upgrade from a role the plan lacks. Pass it only with `org:manage`. */
  planHref?: string | undefined;
  /** Roles are still loading: every role not held stays disabled. */
  pending?: boolean;
  /** Filter mode (a rule, not a grant): a first choice that clears every role, and no Admin implication. */
  any?: string;
  /** The group's heading; defaults to Roles. */
  legend?: string;
}

/**
 * Roles as selectable rows: one level, then add-ons. Admin stands alone: add-ons show checked and disabled under it, and a level replaces it.
 * A role the plan lacks is disabled, with `Included from {Plan}` in place of its line.
 */
export function RolePicker({
  roles,
  onChange,
  error,
  idPrefix = 'role',
  catalog,
  planHref,
  pending = false,
  any,
  legend = 'Roles',
}: RolePickerProps) {
  const exclusive = exclusiveOf(roles);
  const errorId = `${idPrefix}-error`;
  const levels = catalog?.levels ?? ORG_LEVELS.map(fallbackInfo);
  const addOns = catalog?.addOns ?? ORG_ADD_ONS.map(fallbackInfo);
  const first = levels[0]?.role;

  function row(info: OrgRoleInfo, isAddOn: boolean) {
    const { role } = info;
    const checked = roles.includes(role);
    const covered = !any && exclusive !== null && exclusive !== role && isAddOn;
    const locked = !info.available && !checked;
    const off = covered || locked || (pending && !checked);
    const id = `${idPrefix}-${role}`;
    const line = covered && isAddOn ? 'Included in Admin' : null;
    return (
      <label
        key={role}
        htmlFor={id}
        data-checked={checked || undefined}
        className={cn(
          'flex min-h-11 cursor-pointer items-start gap-3 bg-surface-raised px-3 py-2.5 wl-colors',
          'hover:bg-state-hover-tint has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-focus',
          checked && 'bg-accent-subtle hover:bg-accent-subtle',
          off && 'cursor-not-allowed hover:bg-surface-raised',
        )}
      >
        <Checkbox
          id={id}
          checked={checked || covered}
          disabled={off}
          aria-labelledby={`${id}-name`}
          aria-describedby={`${id}-blurb`}
          aria-invalid={(role === first && Boolean(error)) || undefined}
          onCheckedChange={(value) => onChange(toggleRole(roles, role, value === true))}
          className="mt-0.5 pointer-coarse:-my-3 pointer-coarse:-ml-3"
        />
        <RoleIcon id={role} size={20} className={cn('mt-px text-fg-muted', off && 'opacity-50')} />
        <span className={cn('flex min-w-0 flex-1 flex-col', off && 'opacity-50')}>
          <span id={`${id}-name`} className="text-sm font-medium text-fg-strong">
            {info.label}
          </span>
          <span id={`${id}-blurb`} className="text-xs text-fg-muted">
            {line ?? (locked ? null : info.summary)}
            {!line && locked && info.includedFrom ? (
              <span className="inline-flex items-center gap-1">
                Included from <PlanIcon id={info.includedFrom.id} mono className="size-3.5" />
                {info.includedFrom.name}
              </span>
            ) : null}
            {!line && locked && !info.includedFrom ? 'Not on your plan' : null}
          </span>
        </span>
        {locked && planHref ? (
          <Link
            to={planHref}
            aria-label={`Upgrade to ${info.includedFrom?.name ?? 'a higher plan'}`}
            className="shrink-0 cursor-pointer self-center text-xs font-medium text-accent-fg underline-offset-2 hover:underline"
          >
            Upgrade
          </Link>
        ) : null}
      </label>
    );
  }

  function anyRow(label: string) {
    const checked = roles.length === 0;
    const id = `${idPrefix}-any`;
    return (
      <label
        htmlFor={id}
        data-checked={checked || undefined}
        className={cn(
          'flex min-h-11 items-center gap-3 bg-surface-raised px-3 py-2.5 wl-colors',
          'has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-focus',
          checked
            ? 'cursor-not-allowed bg-accent-subtle'
            : 'cursor-pointer hover:bg-state-hover-tint',
        )}
      >
        <Checkbox
          id={id}
          checked={checked}
          disabled={checked}
          onCheckedChange={() => onChange([])}
          className="pointer-coarse:-my-3 pointer-coarse:-ml-3"
        />
        <span className="text-sm font-medium text-fg-strong">{label}</span>
      </label>
    );
  }

  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-medium text-fg">{legend}</legend>
      <div
        className={cn(
          'divide-y divide-border overflow-hidden rounded-md border',
          error ? 'border-danger' : 'border-border-strong',
        )}
      >
        {any ? anyRow(any) : null}
        <fieldset className="m-0 min-w-0 divide-y divide-border border-0 p-0">
          <legend className="sr-only">Level</legend>
          {levels.map((info) => row(info, false))}
        </fieldset>
        <fieldset className="m-0 min-w-0 divide-y divide-border border-0 p-0">
          <legend className="sr-only">Add-ons</legend>
          <p
            aria-hidden="true"
            className="bg-surface px-3 py-1.5 text-xs font-medium text-fg-muted"
          >
            Add-ons
          </p>
          {addOns.map((info) => row(info, true))}
        </fieldset>
      </div>
      {error ? (
        <p id={errorId} className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
