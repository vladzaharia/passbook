import { Link } from '@tanstack/react-router';
import { ArrowRight, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { Button } from '@/web/ui/button.tsx';
import { EntityPicker } from '@/web/ui/entity-picker.tsx';
import {
  FormField,
  IconButton,
  Input,
  SegmentedControl,
  SkeletonRows,
  SwitchRow,
} from '@/web/ui/index.ts';
import { OrgRolePicker } from '@/web/ui/roles/index.ts';
import { PlanCompareSheet } from '../../orgs/features/plan-compare-sheet.tsx';
import { PlanPicker } from '../../orgs/features/plan-picker.tsx';
import type { OrgSeats, RowSeats } from './org-seats.ts';
import type { OrgRow, ProvisionDraft } from './provision-draft.ts';

type Mode = OrgRow['mode'];

export interface OrgRowProps {
  row: OrgRow;
  errors: Record<string, string | undefined>;
  clear: (field: string) => void;
  patch: (next: Partial<OrgRow>) => void;
  setNewName: (name: string) => void;
  seats: RowSeats;
  /** Console Access is chosen: members are counted. */
  console: boolean;
  /** Staff is chosen: the staff link and its seats show. */
  staff: boolean;
  /** The row's own switch; the first row cannot turn it off. */
  canSkipStaff: boolean;
  plans: readonly PresetOptionDto[];
  plansPending: boolean;
  /** The organization is fixed (the wizard opened from its Members page). */
  locked?: boolean;
}

function SeatLine({
  orgId,
  seats,
  line,
}: {
  orgId: string;
  seats: OrgSeats;
  line: (used: number, limit: number, plan: string) => string;
}) {
  if (seats.used === undefined || typeof seats.limit !== 'number') return null;
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 text-sm">
      <span className={seats.full ? 'text-danger' : 'text-fg-muted'}>
        {line(seats.used, seats.limit, seats.plan ?? '')}
      </span>
      {seats.full ? (
        <Button variant="outline" size="sm" iconEnd={<ArrowRight aria-hidden />} asChild>
          <Link to="/admin/o/$orgId/plan" params={{ orgId }} target="_blank" rel="noreferrer">
            {COPY.upgrade}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}

function FixedOrg({ name }: { name?: string | undefined }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{COPY.orgLabel}</span>
      <div className="flex min-h-9 items-center rounded-md border border-border px-3 text-sm">
        {name}
      </div>
    </div>
  );
}

function ExistingOrg({
  row,
  errors,
  clear,
  patch,
  seats,
  locked,
  console: consoleOn,
  staff,
  canSkipStaff,
}: OrgRowProps) {
  return (
    <>
      {locked ? (
        <FixedOrg name={row.orgLabel} />
      ) : (
        <FormField label={COPY.orgLabel} required error={errors.orgId}>
          {(p) => (
            <EntityPicker
              kind="org"
              allOrgs
              excludePersonal
              id={p.id}
              aria-invalid={p['aria-invalid']}
              aria-describedby={p['aria-describedby']}
              value={row.orgId}
              {...(row.orgLabel ? { valueLabel: row.orgLabel } : {})}
              placeholder="Choose an organization"
              onValueChange={(orgId) => {
                patch({ orgId, orgLabel: undefined });
                clear('orgId');
              }}
            />
          )}
        </FormField>
      )}
      {row.orgId && consoleOn ? (
        <SeatLine orgId={row.orgId} seats={seats.members} line={COPY.seats} />
      ) : null}
      {row.orgId && staff ? (
        <SeatLine orgId={row.orgId} seats={seats.staff} line={COPY.staffSeats} />
      ) : null}
      <OrgRolePicker
        orgId={row.orgId}
        planHref={row.orgId ? `/admin/o/${row.orgId}/plan` : undefined}
        roles={row.roles}
        onChange={(roles) => {
          patch({ roles });
          clear('roles');
        }}
        error={errors.roles}
        idPrefix={`provision-role-${row.orgId ?? 'new'}`}
      />
      {staff ? <StaffSwitch row={row} patch={patch} canSkip={canSkipStaff} /> : null}
    </>
  );
}

function StaffSwitch({
  row,
  patch,
  canSkip,
}: {
  row: OrgRow;
  patch: (next: Partial<OrgRow>) => void;
  canSkip: boolean;
}) {
  return (
    <SwitchRow
      label={COPY.staffLink}
      checked={canSkip ? row.staff : true}
      disabled={!canSkip}
      onCheckedChange={(staff) => patch({ staff })}
    />
  );
}

function NewOrg({
  row,
  errors,
  clear,
  patch,
  setNewName,
  plans,
  plansPending,
  staff,
  canSkipStaff,
}: OrgRowProps) {
  const [comparing, setComparing] = useState(false);
  return (
    <>
      <FormField label="Name" required error={errors.name}>
        {(p) => (
          <Input
            {...p}
            autoComplete="off"
            value={row.newName}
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
            value={row.newSlug}
            onChange={(e) => {
              patch({ newSlug: e.target.value, slugEdited: true });
              clear('slug');
            }}
          />
        )}
      </FormField>
      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
        <div className="flex items-center justify-between gap-3">
          <legend className="float-left p-0 text-sm font-medium text-fg">{PLAN_COPY.title}</legend>
          {plans.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              iconEnd={<ArrowRight aria-hidden />}
              onClick={() => setComparing(true)}
            >
              {COPY.compare}
            </Button>
          ) : null}
        </div>
        {plansPending ? (
          <SkeletonRows rows={3} label="Loading plans" />
        ) : (
          <PlanPicker
            plans={plans}
            current={null}
            picked={row.preset}
            onPick={(preset) => patch({ preset })}
          />
        )}
      </fieldset>
      {staff ? <StaffSwitch row={row} patch={patch} canSkip={canSkipStaff} /> : null}
      {comparing ? (
        <PlanCompareSheet
          plans={plans}
          current={row.preset}
          picked={row.preset}
          updatedAt={null}
          onClose={() => setComparing(false)}
        />
      ) : null}
    </>
  );
}

/** One organization row: Existing or New. */
export function OrgRowView(props: OrgRowProps) {
  const { row, patch, clear } = props;
  return (
    <div className="flex flex-col gap-4">
      {props.locked ? null : (
        <SegmentedControl<Mode>
          label={COPY.orgLabel}
          block
          value={row.mode}
          onValueChange={(mode) => {
            patch({ mode });
            clear('orgId');
          }}
          options={(['existing', 'new'] as const).map((value) => ({
            value,
            label: COPY.org[value],
          }))}
        />
      )}
      {row.mode === 'existing' || props.locked ? <ExistingOrg {...props} /> : <NewOrg {...props} />}
    </div>
  );
}

export interface OrgsStepProps {
  d: ProvisionDraft;
  errors: Record<string, string | undefined>;
  clear: (field: string) => void;
  patchRow: (index: number, next: Partial<OrgRow>) => void;
  setNewName: (index: number, name: string) => void;
  addRow: () => void;
  removeRow: (index: number) => void;
  seats: readonly RowSeats[];
  plans: readonly PresetOptionDto[];
  plansPending: boolean;
  locked: boolean;
}

const NO_SEATS: RowSeats['members'] = {
  plan: undefined,
  used: undefined,
  limit: undefined,
  loading: false,
  full: false,
};

/** The organization rows: each Existing or New with its roles and staff link, and Add organization. */
export function OrgsStep(props: OrgsStepProps) {
  const { d, errors, clear, patchRow, setNewName, addRow, removeRow, seats, locked } = props;
  // A row's errors are keyed `<index>.<field>`; the first row's are bare.
  const errorsOf = (i: number) =>
    i === 0
      ? errors
      : Object.fromEntries(
          Object.entries(errors).flatMap(([k, v]) =>
            k.startsWith(`${i}.`) ? [[k.slice(`${i}.`.length), v]] : [],
          ),
        );
  return (
    <div className="flex flex-col gap-4">
      {d.orgs.map((row, i) => (
        <section
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id; removal keeps order.
          key={i}
          aria-label={COPY.orgN(i + 1)}
          className="flex flex-col gap-4 rounded-md border border-border-strong p-3 sm:p-4"
        >
          {d.orgs.length > 1 ? (
            <div className="flex min-h-9 items-center justify-between gap-3">
              <h3 className="text-sm font-medium text-fg-strong">{COPY.orgN(i + 1)}</h3>
              <IconButton
                label={COPY.removeOrg}
                size="sm"
                variant="ghost"
                icon={<X aria-hidden />}
                onClick={() => removeRow(i)}
              />
            </div>
          ) : null}
          <OrgRowView
            row={row}
            errors={errorsOf(i)}
            clear={(field) => clear(i === 0 ? field : `${i}.${field}`)}
            patch={(next) => patchRow(i, next)}
            setNewName={(name) => setNewName(i, name)}
            seats={seats[i] ?? { members: NO_SEATS, staff: NO_SEATS }}
            plans={props.plans}
            plansPending={props.plansPending}
            locked={locked && i === 0}
            console={d.roles.console}
            staff={d.roles.staff}
            canSkipStaff={i > 0}
          />
        </section>
      ))}
      {errors.orgId && d.orgs.length > 1 && d.orgs.every((_, i) => !errorsOf(i).orgId) ? (
        <p role="alert" className="text-xs text-danger">
          {errors.orgId}
        </p>
      ) : null}
      {locked ? null : (
        <Button
          variant="outline"
          iconStart={<Plus aria-hidden />}
          className="self-start"
          onClick={addRow}
        >
          {COPY.addOrg}
        </Button>
      )}
    </div>
  );
}
