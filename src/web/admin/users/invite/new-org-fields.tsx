import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import type { PresetOptionDto } from '@/shared/contracts/entitlement-admin.ts';
import { PLAN_COPY } from '@/shared/copy/plans.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { Button } from '@/web/ui/button.tsx';
import { FormField, Input, SkeletonRows, SwitchRow } from '@/web/ui/index.ts';
import { PlanCompareSheet } from '../../orgs/features/plan-compare-sheet.tsx';
import { PlanPicker } from '../../orgs/features/plan-picker.tsx';
import type { OrgRow } from './provision-draft.ts';

export interface NewOrgProps {
  row: OrgRow;
  errors: Record<string, string | undefined>;
  clear: (field: string) => void;
  patch: (next: Partial<OrgRow>) => void;
  setNewName: (name: string) => void;
  plans: readonly PresetOptionDto[];
  plansPending: boolean;
  staff: boolean;
  canSkipStaff: boolean;
}

export function StaffSwitch({
  row,
  patch,
  canSkip,
  error,
  clear,
}: {
  row: OrgRow;
  patch: (next: Partial<OrgRow>) => void;
  canSkip: boolean;
  error?: string | undefined;
  clear: (field: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <SwitchRow
        label={COPY.staffLink}
        checked={canSkip ? row.staff : true}
        disabled={!canSkip}
        aria-invalid={error ? true : undefined}
        onCheckedChange={(staff) => {
          patch({ staff });
          clear('staff');
        }}
      />
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function NewOrg({
  row,
  errors,
  clear,
  patch,
  setNewName,
  plans,
  plansPending,
  staff,
  canSkipStaff,
}: NewOrgProps) {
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
      {staff ? (
        <StaffSwitch
          row={row}
          patch={patch}
          canSkip={canSkipStaff}
          error={errors.staff}
          clear={clear}
        />
      ) : null}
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
