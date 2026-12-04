import { FlaskConical, KeyRound, Tag, UserPlus, Users } from 'lucide-react';
import type { GroupResult } from '@/shared/contracts/idp-access.ts';
import { IDP_COPY } from '@/shared/copy/idp.ts';
import { groupName } from '@/shared/copy/idp-platform.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import {
  type ResultSpec,
  type ReviewConsequence,
  WizardReview,
  type WizardReviewSection,
} from '@/web/ui/index.ts';
import { rolesText } from './rule-fields.tsx';
import type { GroupForm, StepId } from './use-group-form.ts';

const Org = ENTITY.org.icon;

/** What creating does. A dry run touches nothing, so it says that and no more. */
export function groupConsequences(form: GroupForm, dry: boolean): ReviewConsequence[] {
  if (dry) return [{ icon: FlaskConical, text: 'Dry run: nothing changes in Polaris ID.' }];
  return [
    form.rules.length > 0
      ? {
          icon: Users,
          text: 'Members of these organizations join while they hold an active membership.',
        }
      : { icon: UserPlus, text: 'Add people from the group once it exists.' },
  ];
}

export function GroupReview({
  form,
  orgName,
  dry,
  onEdit,
}: {
  form: GroupForm;
  orgName: (orgId: string) => string;
  dry: boolean;
  onEdit: (step: StepId) => void;
}) {
  const sections: WizardReviewSection<StepId>[] = [
    {
      id: 'name',
      title: 'Group',
      rows: [
        { icon: Tag, title: form.name.trim() },
        { icon: KeyRound, title: groupName(form.key), line: 'Polaris ID name', mono: true },
      ],
    },
    {
      id: 'rules',
      title: 'Rules',
      rows:
        form.rules.length > 0
          ? form.rules.map((r) => ({
              icon: Org,
              title: orgName(r.orgId),
              meta: rolesText(r.orgRoles),
            }))
          : [{ icon: Org, title: 'No org rules' }],
    },
  ];
  return (
    <WizardReview onEdit={onEdit} sections={sections} consequences={groupConsequences(form, dry)} />
  );
}

/** The finish: a group made, or a dry run that changed nothing. */
export function groupResult(
  made: GroupResult,
  rules: number,
  actions: { done: () => void; open: () => void },
): ResultSpec {
  if (made.dryRun)
    return {
      title: 'Dry run done',
      icon: <FlaskConical aria-hidden />,
      kind: 'notice',
      line: IDP_COPY.dryRun,
      onDone: actions.done,
    };
  return {
    title: 'Group created',
    icon: <Users aria-hidden />,
    line: `${groupName(made.key)} is in Polaris ID.`,
    next: [
      rules > 0
        ? {
            title: 'Rules add members',
            line: 'People in these organizations join while their membership is active.',
          }
        : { title: 'Add people', line: 'Open the group to add members by hand.' },
      { title: 'Add claims', line: 'Open the group to set the claims its members carry.' },
    ],
    secondary: { label: 'Open group', onSelect: actions.open },
    onDone: actions.done,
  };
}
