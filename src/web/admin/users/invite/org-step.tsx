import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import type { PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { Button } from '@/web/ui/button.tsx';
import { EntityPicker } from '@/web/ui/entity-picker.tsx';
import { FormField, Input, SegmentedControl, SkeletonRows } from '@/web/ui/index.ts';
import { RolePicker } from '@/web/ui/roles/role-picker.tsx';
import { PlanCompareSheet } from '../../orgs/features/plan-compare-sheet.tsx';
import { PlanPicker } from '../../orgs/features/plan-picker.tsx';
import type { OrgSeats } from './org-seats.ts';
import type { OrgRow } from './provision-draft.ts';

type Mode = OrgRow['mode'];

export interface OrgRowProps {
  row: OrgRow;
  errors: Record<string, string | undefined>;
  clear: (field: string) => void;
  patch: (next: Partial<OrgRow>) => void;
  setNewName: (name: string) => void;
  seats: OrgSeats;
  plans: readonly PresetOptionDto[];
  plansPending: boolean;
  /** The organization is fixed (the wizard opened from its Members page). */
  locked?: boolean;
}

function SeatLine({ orgId, seats }: { orgId: string; seats: OrgSeats }) {
  if (seats.used === undefined || typeof seats.limit !== 'number') return null;
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 text-sm">
      <span className={seats.full ? 'text-danger' : 'text-fg-muted'}>
        {COPY.seats(seats.used, seats.limit, seats.plan ?? '')}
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

function ExistingOrg({ row, errors, clear, patch, seats, locked }: OrgRowProps) {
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
      {row.orgId ? <SeatLine orgId={row.orgId} seats={seats} /> : null}
      <RolePicker
        roles={row.roles}
        onChange={(roles) => {
          patch({ roles });
          clear('roles');
        }}
        error={errors.roles}
        idPrefix="provision-role"
      />
    </>
  );
}

function NewOrg({ row, errors, clear, patch, setNewName, plans, plansPending }: OrgRowProps) {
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
