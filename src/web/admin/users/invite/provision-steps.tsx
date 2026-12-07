import { Link } from '@tanstack/react-router';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { cn } from '@/web/lib/cn.ts';
import { Checkbox, FormField, Input } from '@/web/ui/index.ts';
import type { ProvisionDraft } from './provision-draft.ts';
import { ADMIN_SELECTS, ROLE_GROUPS, type RoleDef, type RoleKey } from './provision-roles.ts';

export interface StepProps {
  d: ProvisionDraft;
  errors: Record<string, string | undefined>;
  clear: (field: string) => void;
}

export function PersonStep({
  d,
  patch,
  errors,
  clear,
  onNavigate,
}: StepProps & { patch: (next: Partial<ProvisionDraft>) => void; onNavigate: () => void }) {
  return (
    <>
      <FormField label="Email" required error={errors.email}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            type="email"
            autoComplete="off"
            value={d.email}
            onChange={(e) => {
              patch({ email: e.target.value });
              clear('email');
            }}
          />
        )}
      </FormField>
      {errors.email === COPY.pending ? (
        <Link
          to="/admin/platform/users"
          search={{ view: 'pending' }}
          onClick={onNavigate}
          className="-mt-3 text-xs text-accent-fg"
        >
          {COPY.pendingLink}
        </Link>
      ) : null}
      <FormField label="Name" error={errors.name}>
        {(p) => (
          <Input
            {...p}
            maxLength={100}
            autoComplete="off"
            value={d.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        )}
      </FormField>
    </>
  );
}

function RoleRow({
  role,
  checked,
  invalid,
  locked,
  onChange,
}: {
  role: RoleDef;
  checked: boolean;
  invalid: boolean;
  locked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = `provision-role-${role.key}`;
  const Icon = role.icon;
  return (
    <label
      htmlFor={id}
      data-checked={checked || undefined}
      className={cn(
        'flex min-h-14 cursor-pointer items-center gap-3 bg-surface-raised px-3 py-2.5 wl-colors',
        'hover:bg-state-hover-tint has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-focus',
        checked && 'bg-accent-subtle hover:bg-accent-subtle',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'grid size-9 shrink-0 place-items-center rounded-md border border-border bg-surface-sunken text-fg-muted wl-colors',
          checked && 'border-accent bg-surface-raised text-accent-fg',
        )}
      >
        <Icon className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={`${id}-name`} className="text-sm font-medium text-fg-strong">
          {role.name}
        </span>
        <span id={`${id}-meaning`} className="text-xs text-fg-muted">
          {role.meaning}
        </span>
        {role.tag && checked ? (
          <span className="text-xs text-fg-muted sm:hidden">{role.tag}</span>
        ) : null}
      </span>
      {role.tag && checked ? (
        <span className="hidden shrink-0 text-xs text-fg-muted sm:block">{role.tag}</span>
      ) : null}
      <Checkbox
        id={id}
        checked={checked}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-meaning`}
        aria-invalid={invalid || undefined}
        disabled={locked}
        onCheckedChange={(value) => onChange(value === true)}
      />
    </label>
  );
}

export function AccessStep({
  d,
  errors,
  onRole,
}: Pick<StepProps, 'd' | 'errors'> & { onRole: (key: RoleKey, on: boolean) => void }) {
  const error = errors.access;
  return (
    <fieldset
      aria-describedby={error ? 'provision-access-error' : undefined}
      className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
    >
      <legend className="sr-only">Access</legend>
      {ROLE_GROUPS.map((group) => (
        <div key={group.label} className="flex flex-col gap-2">
          <p className="text-xs font-medium text-fg-muted">{group.label}</p>
          <div
            className={cn(
              'divide-y divide-border overflow-hidden rounded-md border',
              error ? 'border-danger' : 'border-border-strong',
            )}
          >
            {group.roles.map((role) => (
              <RoleRow
                key={role.key}
                role={role}
                checked={d.roles[role.key]}
                invalid={Boolean(error)}
                locked={d.roles.platformAdmin && ADMIN_SELECTS.includes(role.key)}
                onChange={(on) => onRole(role.key, on)}
              />
            ))}
          </div>
        </div>
      ))}
      {error ? (
        <p id="provision-access-error" role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
