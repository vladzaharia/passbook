import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { GroupResult } from '@/shared/contracts/idp-access.ts';
import { useWizard, WizardDialog } from '@/web/ui/index.ts';
import { useIdpStatus } from '../../idp/status-queries.ts';
import { useOrgNames } from '../../orgs/queries.ts';
import { GroupReview, groupResult } from './group-wizard-review.tsx';
import { StepName, StepRules } from './group-wizard-steps.tsx';
import { useGroupActions } from './queries.ts';
import { FIELD_STEP, HINTS, STEPS, useGroupForm } from './use-group-form.ts';

/** New group: name and key, optional org rules, review. Members and claims are added on the group's page. */
export function GroupWizard({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { create } = useGroupActions();
  const navigate = useNavigate();
  const orgName = useOrgNames();
  const form = useGroupForm();
  const dry = useIdpStatus().data?.mode === 'dry_run';
  const [made, setMade] = useState<GroupResult>();
  const w = useWizard({
    open,
    steps: STEPS.map((s) => ({
      ...s,
      summary:
        s.id === 'name' && form.name.trim()
          ? form.name.trim()
          : s.id === 'rules' && form.rules.length > 0
            ? `${form.rules.length} ${form.rules.length === 1 ? 'rule' : 'rules'}`
            : undefined,
    })),
    errors: form.errors,
    hints: HINTS,
    fieldStep: FIELD_STEP,
    onFinish: async () =>
      setMade(
        await create.mutateAsync({
          key: form.key,
          friendlyName: form.name.trim(),
          ...(form.rules.length > 0
            ? {
                rules: form.rules.map((r) => ({
                  orgId: r.orgId,
                  ...(r.orgRoles.length > 0 ? { orgRoles: r.orgRoles } : {}),
                })),
              }
            : {}),
        }),
      ),
  });
  const done = () => onOpenChange(false);
  return (
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New group"
      wizard={w}
      dirty={form.dirty}
      finishLabel="Create group"
      busy={create.isPending}
      onClose={() => {
        form.reset();
        setMade(undefined);
      }}
      result={
        made
          ? groupResult(made, form.rules.length, {
              done,
              open: () => {
                done();
                void navigate({ to: '/admin/platform/groups/$key', params: { key: made.key } });
              },
            })
          : undefined
      }
    >
      {w.id === 'name' ? <StepName form={form} errors={w.errors} /> : null}
      {w.id === 'rules' ? <StepRules form={form} errors={w.errors} /> : null}
      {w.id === 'review' ? (
        <GroupReview form={form} orgName={orgName} dry={dry} onEdit={w.go} />
      ) : null}
    </WizardDialog>
  );
}
