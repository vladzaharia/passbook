import { Building2 } from 'lucide-react';
import { useMemo } from 'react';
import type { OrgRole } from '@/shared/contracts/org-membership.ts';
import { Combobox, type ComboboxOption } from '@/web/ui/index.ts';
import { ROLE_LABELS, RolePicker } from '@/web/ui/roles/index.ts';
import { useOrgList } from '../../orgs/queries.ts';

/** The organizations a rule may name: personal orgs and sandboxes never. `taken` are already in use. */
export function RuleOrgPicker({
  value,
  onValueChange,
  taken = [],
  id,
  ...aria
}: {
  value: string | undefined;
  onValueChange: (orgId: string) => void;
  taken?: readonly string[];
  id?: string;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: true | undefined;
}) {
  const orgs = useOrgList();
  const options = useMemo<ComboboxOption[]>(
    () =>
      (orgs.data?.items ?? [])
        .filter((o) => !o.personal && !taken.includes(o.id))
        .map((o) => ({
          value: o.id,
          label: o.name,
          icon: <Building2 aria-hidden className="size-4 shrink-0 text-fg-muted" />,
        })),
    [orgs.data, taken],
  );
  return (
    <Combobox
      id={id}
      options={options}
      value={value}
      onValueChange={onValueChange}
      placeholder="Pick an organization"
      searchPlaceholder="Search organizations"
      emptyText={orgs.isPending ? 'Loading' : 'No organizations'}
      {...aria}
    />
  );
}

/** The org roles a rule needs, in the shared picker; none picked means any role. */
export function RoleChips({
  value,
  onChange,
  label = 'Org roles',
}: {
  value: readonly OrgRole[];
  onChange: (next: OrgRole[]) => void;
  label?: string;
}) {
  return (
    <RolePicker
      roles={value}
      onChange={onChange}
      idPrefix="rule-role"
      legend={label}
      any="Any role"
    />
  );
}

/** "Any role" or the picked roles, for a rule that exists. */
export const rolesText = (roles: readonly OrgRole[] | null): string =>
  roles && roles.length > 0 ? roles.map((r) => ROLE_LABELS[r]).join(', ') : 'Any role';
