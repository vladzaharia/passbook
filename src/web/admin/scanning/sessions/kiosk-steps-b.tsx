import type { ScanRole } from '@/shared/contracts/scan.ts';
import { zoneLabel } from '@/web/lib/timezones.ts';
import {
  Callout,
  CheckboxField,
  FormField,
  Input,
  QueryFailed,
  SegmentedControl,
  Select,
  SwitchRow,
  WeekGrid,
} from '@/web/ui/index.ts';
import { useEligibleTemplates } from '../scanner-api.ts';
import { useKioskAgreements } from './kiosk-api.ts';
import {
  type FieldMode,
  type Handoff,
  type IdleReset,
  type KioskDraft,
  WALKIN_KEYS,
  withOwnHours,
} from './kiosk-draft.ts';
import { Titled } from './kiosk-titled.tsx';
import { hoursProblem } from './session-hours.ts';

type Set = (patch: Partial<KioskDraft>) => void;
type Errors = Partial<Record<string, string>>;

export const FIELD_LABEL = {
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email',
  phone: 'Phone',
  company: 'Company',
  visiting: 'Visiting',
  news: 'News and offers',
} as const;
export const ROLE_LABEL: Record<'door' | 'desk' | 'manager', string> = {
  door: 'Door',
  desk: 'Desk',
  manager: 'Manager',
};
export const HANDOFF_LABEL: Record<Handoff, string> = {
  both: 'QR and email',
  qr: 'QR',
  email: 'Email',
};

export function WalkinStep({
  draft,
  set,
  errors,
  orgId,
}: {
  draft: KioskDraft;
  set: Set;
  errors: Errors;
  orgId: string;
}) {
  const templates = useEligibleTemplates(orgId, true);
  const agreements = useKioskAgreements('agreement', true);
  const waivers = useKioskAgreements('waiver', true);
  const items = (templates.data?.pages ?? [])
    .flatMap((p) => p.items)
    .filter((t) => t.supportsCheckIn !== false);
  const forms = [...(agreements.data ?? []), ...(waivers.data ?? [])];
  if (templates.isError) return <QueryFailed error={templates.error} subject="passes" />;
  return (
    <div className="grid gap-6">
      <FormField label="Pass for new guests" required error={errors.templateId}>
        {(p) => (
          <Select
            {...p}
            value={draft.templateId}
            placeholder="Choose a pass"
            onValueChange={(templateId) => set({ templateId })}
            options={items.map((t) => ({ value: t.templateId, label: t.name }))}
          />
        )}
      </FormField>
      <fieldset className="m-0 grid gap-3 border-0 p-0">
        <legend className="mb-1 text-sm font-medium text-fg-strong">Ask for</legend>
        {WALKIN_KEYS.map((key) => (
          <div key={key} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">{FIELD_LABEL[key]}</span>
            <SegmentedControl
              label={FIELD_LABEL[key]}
              value={draft.fields[key]}
              onValueChange={(v: FieldMode) => set({ fields: { ...draft.fields, [key]: v } })}
              options={[
                { value: 'required', label: 'Required' },
                { value: 'optional', label: 'Optional' },
                { value: 'off', label: 'Off' },
              ]}
            />
          </div>
        ))}
        {errors.fields ? <Callout tone="warning">{errors.fields}</Callout> : null}
      </fieldset>
      <Titled title="Pass handoff">
        <SegmentedControl
          label="Pass handoff"
          value={draft.handoff}
          onValueChange={(handoff) => set({ handoff })}
          options={(['both', 'qr', 'email'] as const).map((value) => ({
            value,
            label: HANDOFF_LABEL[value],
          }))}
        />
      </Titled>
      <SwitchRow
        label="Email the host"
        checked={draft.emailHost}
        onCheckedChange={(emailHost) => set({ emailHost })}
      />
      {forms.length ? (
        <fieldset className="m-0 grid gap-2 border-0 p-0">
          <legend className="mb-1 text-sm font-medium text-fg-strong">Agreements</legend>
          {forms.map((a) => (
            <CheckboxField
              key={a.id}
              label={a.title}
              checked={draft.agreementIds.includes(a.id)}
              disabled={!draft.agreementIds.includes(a.id) && draft.agreementIds.length >= 5}
              onCheckedChange={(on) =>
                set({
                  agreementIds: on
                    ? [...draft.agreementIds, a.id]
                    : draft.agreementIds.filter((id) => id !== a.id),
                })
              }
            />
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}

export function ScreenStep({
  draft,
  set,
  errors,
  timeZone,
}: {
  draft: KioskDraft;
  set: Set;
  errors: Errors;
  timeZone: string;
}) {
  const problem = draft.ownStaffed ? hoursProblem(true, draft.staffedHours) : null;
  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <Titled title="Staffed hours">
          <SegmentedControl
            label="Staffed hours"
            value={draft.ownStaffed ? 'own' : 'same'}
            onValueChange={(v) =>
              set({
                ownStaffed: v === 'own',
                staffedHours: withOwnHours(v === 'own', draft.staffedHours),
              })
            }
            options={[
              { value: 'same', label: 'Same as hours' },
              { value: 'own', label: 'Own hours' },
            ]}
          />
        </Titled>
        {draft.ownStaffed ? (
          <>
            <p className="text-xs text-fg-muted">Times are in {zoneLabel(timeZone)}.</p>
            <WeekGrid
              label="Staffed"
              hours={draft.staffedHours}
              mergeKey="kiosk-staffed"
              onChange={(staffedHours) => set({ staffedHours })}
            />
            {problem ? <Callout tone="warning">{problem}</Callout> : null}
          </>
        ) : null}
      </div>
      <FormField label="When no one is at the desk" required error={errors.unstaffedText}>
        {(p) => (
          <Input
            {...p}
            value={draft.unstaffedText}
            maxLength={80}
            onChange={(e) => set({ unstaffedText: e.target.value })}
          />
        )}
      </FormField>
      <Titled title="Reset after idle">
        <SegmentedControl
          label="Reset after idle"
          value={String(draft.idleReset) as `${IdleReset}`}
          onValueChange={(v) => set({ idleReset: Number(v) as IdleReset })}
          options={(['30', '45', '60'] as const).map((value) => ({ value, label: `${value} s` }))}
        />
      </Titled>
    </div>
  );
}

const roles = (['door', 'desk', 'manager'] as const).map((value) => ({
  value,
  label: ROLE_LABEL[value],
}));

export function StaffStep({ draft, set }: { draft: KioskDraft; set: Set }) {
  return (
    <div className="grid gap-6">
      <FormField label="Leave kiosk mode">
        {(p) => (
          <Select
            {...p}
            value={draft.exitRole}
            onValueChange={(v) => set({ exitRole: v as ScanRole })}
            options={roles}
          />
        )}
      </FormField>
      <FormField label="Override a refusal">
        {(p) => (
          <Select
            {...p}
            value={draft.overrideRole}
            onValueChange={(v) => set({ overrideRole: v as ScanRole })}
            options={roles}
          />
        )}
      </FormField>
    </div>
  );
}
