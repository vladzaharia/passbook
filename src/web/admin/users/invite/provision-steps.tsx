import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { GroupListSchema } from '@/shared/contracts/idp-access.ts';
import { ORG_BOUND_PRESETS } from '@/shared/contracts/orgs.ts';
import { IDP_COPY } from '@/shared/copy/idp.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { api } from '@/web/lib/api.ts';
import { cn } from '@/web/lib/cn.ts';
import { EntityPicker } from '@/web/ui/entity-picker.tsx';
import {
  CheckboxField,
  FormField,
  Input,
  SegmentedControl,
  Select,
  SkeletonRows,
  SwitchRow,
} from '@/web/ui/index.ts';
import { usePresets } from '../../orgs/features/preset-queries.ts';
import { RolePicker } from '../../orgs/role-picker.tsx';
import { hasOrg, type OrgMode, type ProvisionDraft } from './provision-draft.ts';

interface StepProps {
  d: ProvisionDraft;
  patch: (next: Partial<ProvisionDraft>) => void;
  errors: Record<string, string | undefined>;
  clear: (field: string) => void;
}

export function PersonStep({
  d,
  patch,
  errors,
  clear,
  onNavigate,
}: StepProps & { onNavigate: () => void }) {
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

const GROUPS_ERROR = 'provision-groups-error';
const NONE_ERROR = 'provision-none-error';

function GroupsPicker({ d, patch, error }: Pick<StepProps, 'd' | 'patch'> & { error?: string }) {
  const [open, setOpen] = useState(d.groups.length > 0);
  const groups = useQuery({
    queryKey: ['idp', 'invite-groups'],
    retry: false,
    queryFn: async ({ signal }) =>
      (await api.get('/api/v1/platform/idp/groups', GroupListSchema, { signal })).items.filter(
        (g) => g.kind !== 'role' && g.flags.length === 0,
      ),
  });
  const choices = groups.data ?? [];
  if (!groups.isPending && choices.length === 0) return null;
  return (
    <div className="border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-describedby={error ? GROUPS_ERROR : undefined}
        onClick={() => setOpen(!open)}
        className="flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 text-sm font-medium text-fg-strong"
      >
        <span>{d.groups.length ? `Groups (${d.groups.length})` : 'Groups'}</span>
        <ChevronDown aria-hidden className={cn('size-4 wl-colors', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="mt-2 flex flex-col gap-2">
          {groups.isPending ? <SkeletonRows rows={2} label="Loading groups" /> : null}
          {choices.map((g) => (
            <CheckboxField
              key={g.key}
              label={g.friendlyName ?? g.name}
              checked={d.groups.includes(g.key)}
              onCheckedChange={(on) =>
                patch({
                  groups: on === true ? [...d.groups, g.key] : d.groups.filter((k) => k !== g.key),
                })
              }
            />
          ))}
          {error ? (
            <p id={GROUPS_ERROR} role="alert" className="text-xs text-danger">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function AccessStep({ d, patch, errors }: StepProps) {
  const canPersonal = d.developer || hasOrg(d);
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
      <legend className="sr-only">Access</legend>
      <SwitchRow
        label={IDP_COPY.role.developer}
        checked={d.developer}
        onCheckedChange={(developer) => patch({ developer })}
      />
      <SwitchRow
        label={IDP_COPY.role.support}
        checked={d.support}
        onCheckedChange={(support) => patch({ support })}
      />
      <SwitchRow
        label={IDP_COPY.role.personal}
        checked={canPersonal && d.personalWanted}
        disabled={!canPersonal}
        onCheckedChange={(personalWanted) => patch({ personalWanted })}
      />
      <GroupsPicker d={d} patch={patch} error={errors.groups} />
    </fieldset>
  );
}

export function OrgStep({
  d,
  patch,
  errors,
  clear,
  setNewName,
}: StepProps & { setNewName: (n: string) => void }) {
  const presets = usePresets();
  const plans = (presets.data?.presets ?? []).filter(
    (p) => !(ORG_BOUND_PRESETS as readonly string[]).includes(p.preset),
  );
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl<OrgMode>
        label="Organization"
        block
        aria-describedby={errors.none ? NONE_ERROR : undefined}
        value={d.orgMode}
        onValueChange={(orgMode) => {
          patch({ orgMode });
          clear('none');
        }}
        options={(['none', 'existing', 'new'] as const).map((value) => ({
          value,
          label: COPY.org[value],
        }))}
      />
      {errors.none ? (
        <p id={NONE_ERROR} role="alert" className="text-xs text-danger">
          {errors.none}
        </p>
      ) : null}
      {d.orgMode === 'existing' ? (
        <>
          <FormField label="Organization" required error={errors.orgId}>
            {(p) => (
              <EntityPicker
                kind="org"
                excludePersonal
                id={p.id}
                aria-invalid={p['aria-invalid']}
                aria-describedby={p['aria-describedby']}
                value={d.orgId}
                {...(d.orgLabel ? { valueLabel: d.orgLabel } : {})}
                placeholder="Choose an organization"
                onValueChange={(orgId) => {
                  patch({ orgId, orgLabel: undefined });
                  clear('orgId');
                }}
              />
            )}
          </FormField>
          <RolePicker
            roles={d.roles}
            onChange={(roles) => {
              patch({ roles });
              clear('roles');
            }}
            error={errors.roles}
            idPrefix="provision-role"
          />
        </>
      ) : null}
      {d.orgMode === 'new' ? (
        <>
          <FormField label="Name" required error={errors.name}>
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={d.newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  clear('name');
                }}
              />
            )}
          </FormField>
          <FormField label="Slug" required error={errors.slug}>
            {(p) => (
              <Input
                {...p}
                className="font-mono"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                value={d.newSlug}
                onChange={(e) => {
                  patch({ newSlug: e.target.value, slugEdited: true });
                  clear('slug');
                }}
              />
            )}
          </FormField>
          {plans.length > 0 ? (
            <FormField label="Plan" error={errors.preset}>
              {(p) => (
                <Select
                  {...p}
                  value={d.preset}
                  onValueChange={(preset) => patch({ preset })}
                  options={plans.map((x) => ({ value: x.preset, label: x.label }))}
                />
              )}
            </FormField>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
