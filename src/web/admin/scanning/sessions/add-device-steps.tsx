import { Bell, MapPin } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ScanRole } from '@/shared/contracts/scan.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import {
  ChoiceGroup,
  type ChoiceOption,
  Combobox,
  FormField,
  Input,
  SectionHead,
  SegmentedControl,
} from '@/web/ui/index.ts';
import type { AddDeviceDraft } from './add-device-draft.ts';

export type Gate = NonNullable<ChoiceOption<string>['gate']>;
type Set = (patch: Partial<AddDeviceDraft>) => void;

const opts = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="mb-2 text-sm font-medium text-fg">{label}</span>
      {children}
    </div>
  );
}
const INPUTS: AddDeviceDraft['input'][] = ['auto', 'touch', 'keys'];

/** The name, and for a staff device how it takes input. */
export function DeviceStep({
  draft,
  set,
  error,
  onTyped,
}: {
  draft: AddDeviceDraft;
  set: Set;
  error?: string | undefined;
  onTyped: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <FormField label="Device name" required error={error}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            value={draft.name}
            onChange={(e) => {
              onTyped();
              set({ name: e.target.value });
            }}
            placeholder="Front desk iPad"
            maxLength={40}
            autoComplete="off"
          />
        )}
      </FormField>
      {draft.kind === 'staff' ? (
        <Labelled label={SCAN_HELP_COPY.input.label}>
          <SegmentedControl
            label={SCAN_HELP_COPY.input.label}
            block
            value={draft.input}
            onValueChange={(input) => set({ input })}
            options={INPUTS.map((value) => ({ value, label: SCAN_HELP_COPY.input[value] }))}
          />
        </Labelled>
      ) : null}
    </div>
  );
}

/** Shared or Personal (with the person), and the highest role that signs in. */
export function SignInStep({
  draft,
  set,
  staff,
  errors,
  gate,
}: {
  draft: AddDeviceDraft;
  set: Set;
  staff: readonly { id: string; name: string }[];
  errors: Record<string, string | undefined>;
  /** Personal needs a plan the org is not on. */
  gate?: Gate | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ChoiceGroup<AddDeviceDraft['ownership']>
        label="Owner"
        idPrefix="add-owner"
        layout="tiles"
        columns={2}
        value={draft.ownership}
        onChange={(ownership) => set({ ownership, personalStaffId: '' })}
        sections={[
          {
            options: [
              { value: 'shared', label: SCAN_HELP_COPY.ownership.shared },
              {
                value: 'personal',
                label: SCAN_HELP_COPY.ownership.personal,
                ...(gate ? { gate } : {}),
              },
            ],
          },
        ]}
      />
      {draft.ownership === 'personal' ? (
        <FormField label="Person" required error={errors.personalStaffId}>
          {(p) => (
            <Combobox
              {...p}
              value={draft.personalStaffId}
              onValueChange={(personalStaffId) => set({ personalStaffId })}
              placeholder="Choose a person"
              options={staff.map((s) => ({ value: s.id, label: s.name }))}
            />
          )}
        </FormField>
      ) : null}
      <Labelled label="Highest role">
        <SegmentedControl<ScanRole>
          label="Highest role"
          block
          value={draft.ceiling}
          onValueChange={(ceiling) => set({ ceiling })}
          options={opts(SCAN_HELP_COPY.ceiling)}
        />
      </Labelled>
    </div>
  );
}

const ALL = 'all';

/** Who hears a request, and which zones ring here. */
export function AlertsStep({
  draft,
  set,
  zones,
  gate,
}: {
  draft: AddDeviceDraft;
  set: Set;
  zones: readonly { id: string; name: string }[];
  gate?: Gate | undefined;
}) {
  const on = draft.alerts !== 'off';
  const covered = draft.coverage;
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <SectionHead
        icon={Bell}
        title="Alerts"
        id="add-alerts"
        toggle={{
          checked: on,
          label: 'Alerts',
          onChange: (next) => set({ alerts: next ? 'default' : 'off' }),
        }}
      >
        <ChoiceGroup<'default' | 'ring' | 'badge'>
          label="Alerts"
          hideLabel
          idPrefix="add-alert"
          value={draft.alerts === 'off' ? 'default' : draft.alerts}
          onChange={(alerts) => set({ alerts })}
          sections={[
            {
              options: [
                { value: 'default', label: 'Default' },
                { value: 'ring', label: SCAN_HELP_COPY.alerts.ring, ...(gate ? { gate } : {}) },
                { value: 'badge', label: SCAN_HELP_COPY.alerts.badge },
              ],
            },
          ]}
        />
      </SectionHead>
      {zones.length ? (
        <SectionHead icon={MapPin} title="Coverage" id="add-coverage">
          <ChoiceGroup<string>
            multiple
            label="Coverage"
            hideLabel
            idPrefix="add-zone"
            value={covered === null ? [ALL] : covered}
            exclusive={zones.map((z) => [ALL, z.id])}
            onChange={(next) => {
              const ids = next.filter((v) => v !== ALL);
              set({ coverage: next.includes(ALL) || !ids.length ? null : ids });
            }}
            sections={[
              {
                options: [
                  { value: ALL, label: 'All zones' },
                  ...zones.map((z) => ({ value: z.id, label: z.name, ...(gate ? { gate } : {}) })),
                ],
              },
            ]}
          />
        </SectionHead>
      ) : null}
    </div>
  );
}
