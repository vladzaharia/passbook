import type { ScanRole } from '@/shared/contracts/scan.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { CheckboxField, FormField, Select } from '@/web/ui/index.ts';
import type { AddDeviceDraft } from './add-device-draft.ts';

const opts = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

export interface StaffOption {
  id: string;
  name: string;
}
export interface ZoneOption {
  id: string;
  name: string;
}

/** Shared or Personal, the person, and the highest role that signs in. */
export function SignInFields({
  draft,
  set,
  staff,
  errors,
  onGated,
}: {
  draft: AddDeviceDraft;
  set: (patch: Partial<AddDeviceDraft>) => void;
  staff: readonly StaffOption[];
  /** Personal is below the plan: opens its Included from page. */
  onGated?: (() => void) | undefined;
  errors: Record<string, string | undefined>;
}) {
  return (
    <div className="grid gap-6">
      <FormField label="Owner">
        {(p) => (
          <Select
            {...p}
            value={draft.ownership}
            onValueChange={(v) => {
              if (v === 'personal' && onGated) return onGated();
              set({ ownership: v as AddDeviceDraft['ownership'], personalStaffId: '' });
            }}
            options={opts(SCAN_HELP_COPY.ownership)}
          />
        )}
      </FormField>
      {draft.ownership === 'personal' ? (
        <FormField label="Person" required error={errors.personalStaffId}>
          {(p) => (
            <Select
              {...p}
              value={draft.personalStaffId}
              onValueChange={(personalStaffId) => set({ personalStaffId })}
              placeholder="Choose a person"
              options={staff.map((s) => ({ value: s.id, label: s.name }))}
            />
          )}
        </FormField>
      ) : null}
      <FormField label="Who can sign in">
        {(p) => (
          <Select
            {...p}
            value={draft.ceiling}
            onValueChange={(v) => set({ ceiling: v as ScanRole })}
            options={opts(SCAN_HELP_COPY.ceiling)}
          />
        )}
      </FormField>
    </div>
  );
}

/** Who hears a request, and which zones ring here. */
export function AlertFields({
  draft,
  set,
  zones,
  onGated,
}: {
  draft: AddDeviceDraft;
  set: (patch: Partial<AddDeviceDraft>) => void;
  zones: readonly ZoneOption[];
  /** Ring and coverage are below the plan: opens their Included from page. */
  onGated?: (() => void) | undefined;
}) {
  const covered = draft.coverage;
  return (
    <div className="grid gap-6">
      <FormField label="Alerts">
        {(p) => (
          <Select
            {...p}
            value={draft.alerts}
            onValueChange={(v) => {
              if (v === 'ring' && onGated) return onGated();
              set({ alerts: v as AddDeviceDraft['alerts'] });
            }}
            options={[{ value: 'default', label: 'Default' }, ...opts(SCAN_HELP_COPY.alerts)]}
          />
        )}
      </FormField>
      {zones.length ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-fg">Coverage</legend>
          <CheckboxField
            label="All zones"
            checked={covered === null}
            onCheckedChange={(on) => {
              if (on !== true && onGated) return onGated();
              set({ coverage: on === true ? null : zones.map((z) => z.id) });
            }}
          />
          {zones.map((z) => (
            <CheckboxField
              key={z.id}
              label={z.name}
              checked={covered === null || covered.includes(z.id)}
              disabled={covered === null}
              onCheckedChange={(on) =>
                onGated
                  ? onGated()
                  : set({
                      coverage: (covered ?? [])
                        .filter((id) => id !== z.id)
                        .concat(on === true ? z.id : []),
                    })
              }
            />
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}
