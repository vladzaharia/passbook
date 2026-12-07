import { Globe2, ListChecks, ScanLine } from 'lucide-react';
import { MINTABLE_SCOPES } from '@/shared/contracts/api-keys.ts';
import type { OrgCapability } from '@/shared/contracts/org-membership.ts';
import { ChoiceGroup, type ChoiceOption, SectionHead, SegmentedControl } from '@/web/ui/index.ts';
import { ROLE_LABELS, ROLES, useOrgRoleCatalog } from '@/web/ui/roles/index.ts';
import { keyPresets } from './key-access.ts';
import { offeredPlatformScopes } from './key-kind-fields.ts';
import { PRESET_FACT } from './key-presets.ts';
import { ScopePicker } from './scope-picker.tsx';
import { TerminalRows } from './scope-rows.tsx';
import type { KeyForm } from './use-key-form.ts';

const FLAVOURS = [
  { value: 'platform', label: 'Platform' },
  { value: 'all', label: 'All organizations' },
] as const;

/** A tile's title is one line; the parenthetical moves to its line. */
const NO_SECRETS = / \(no secrets\)$/;

/** What the key may do: a preset, a role, or scopes picked one by one. */
export function StepAccess({
  form,
  orgId,
  capabilities,
  developerOrg,
  errors,
}: {
  form: KeyForm;
  orgId: string | null;
  capabilities: readonly OrgCapability[] | null;
  developerOrg: boolean;
  errors: Record<string, string | undefined>;
}) {
  const platform = orgId === null;
  const catalog = useOrgRoleCatalog(orgId).data;
  const canManage = capabilities?.includes('org:manage') ?? false;
  const roleOptions: ChoiceOption<string>[] = ROLES.map((r) => {
    const info = [...(catalog?.levels ?? []), ...(catalog?.addOns ?? [])].find((i) => i.role === r);
    const label = ROLE_LABELS[r];
    if (!info || info.available) return { value: r, label };
    return info.includedFrom
      ? {
          value: r,
          label,
          gate: {
            plan: info.includedFrom,
            href: `/admin/o/${orgId}/plan`,
            canManage,
          },
        }
      : { value: r, label, disabled: 'Not on your plan' };
  });
  const { holdable, presets, preset } = keyPresets(form, orgId, capabilities, developerOrg);
  const current = form.role ?? (form.custom || !preset ? 'custom' : preset.id);
  const platformScopes = offeredPlatformScopes();
  const switcher =
    platform && platformScopes.length > 0 ? (
      <SectionHead icon={Globe2} title="Reaches" id="key-reach">
        <SegmentedControl
          label="Reaches"
          options={FLAVOURS}
          value={form.flavour}
          onValueChange={form.changeFlavour}
        />
      </SectionHead>
    ) : null;
  if (form.onPlatform)
    return (
      <>
        {switcher}
        {form.idpSession ? (
          <SectionHead icon={ListChecks} title="Scopes" id="key-scopes">
            <ScopePicker
              offered={platformScopes}
              value={form.scopes}
              onChange={form.set}
              note={form.note}
              error={errors.scopes}
            />
          </SectionHead>
        ) : (
          <p role="alert" className="text-sm text-danger">
            {form.errors.access && 'scopes' in form.errors.access
              ? form.errors.access.scopes
              : null}
          </p>
        )}
      </>
    );
  const pick = (id: string) => {
    const role = ROLES.find((r) => r === id);
    if (role) return form.setAccess(role);
    form.setAccess('scopes');
    if (id === 'custom') return form.setCustom(true);
    form.setCustom(false);
    form.set([...(presets.find((p) => p.id === id)?.scopes ?? [])]);
  };
  return (
    <>
      {switcher}
      <div data-tour="ak-access">
        <ChoiceGroup
          idPrefix="key-access"
          label="Access"
          hideLabel
          layout="tiles"
          value={current}
          onChange={pick}
          error={errors.roles}
          sections={[
            {
              label: 'Presets',
              options: [
                ...presets.map((p) => {
                  const bare = p.label.replace(NO_SECRETS, '');
                  return {
                    value: p.id,
                    label: bare,
                    line: `${PRESET_FACT[p.id] ?? ''}${bare === p.label ? '' : ' No secrets.'}`,
                  };
                }),
                {
                  value: 'custom',
                  label: 'Custom',
                  line: 'Pick scopes one by one.',
                  ...(form.scopes.length && current === 'custom'
                    ? { tag: { text: `${form.scopes.length} picked` } }
                    : {}),
                },
              ],
            },
            ...(platform || form.cap
              ? []
              : [
                  {
                    label: 'Or a role',
                    options: roleOptions,
                  },
                ]),
          ]}
        />
      </div>
      {current !== 'custom' ? null : (
        <SectionHead icon={ListChecks} title="Scopes" id="key-scopes">
          <ScopePicker
            offered={MINTABLE_SCOPES.filter((s) => holdable.includes(s))}
            value={form.scopes}
            onChange={form.set}
            note={form.note}
            error={errors.scopes}
          />
        </SectionHead>
      )}
      {form.scansWrite && !platform ? (
        <SectionHead icon={ScanLine} title="Terminals" id="key-terminals">
          <TerminalRows
            orgId={orgId}
            value={form.terminalIds}
            onChange={form.setTerminalIds}
            error={errors.terminalIds}
          />
        </SectionHead>
      ) : null}
    </>
  );
}
