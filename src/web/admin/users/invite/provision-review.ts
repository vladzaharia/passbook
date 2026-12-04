import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import type { WizardReviewSection } from '@/web/ui/index.ts';
import { ROLE_LABELS } from '../../orgs/org-roles.ts';
import { needsOrg, type ProvisionDraft } from './provision-draft.ts';
import type { RoleDef } from './provision-roles.ts';

type StepId = 'person' | 'access' | 'org' | 'review';

/** The Review step: the person, each role, the organization with its plan, and how it is sent. */
export function reviewSections({
  d,
  picked,
  orgName,
  plan,
  dry,
}: {
  d: ProvisionDraft;
  picked: readonly RoleDef[];
  orgName: string | undefined;
  plan: string | undefined;
  dry: boolean;
}): WizardReviewSection<StepId>[] {
  const row = d.orgs[0];
  const sections: WizardReviewSection<StepId>[] = [
    {
      id: 'person',
      title: COPY.steps.person,
      items: [
        { label: 'Email', value: d.email.trim() },
        ...(d.name.trim() ? [{ label: 'Name', value: d.name.trim() }] : []),
      ],
    },
    {
      id: 'access',
      title: COPY.steps.access,
      items: picked.map((r) => ({ label: r.name, value: r.meaning })),
    },
  ];
  if (needsOrg(d) && row) {
    const fresh = row.mode === 'new';
    sections.push({
      id: 'org',
      title: COPY.orgLabel,
      items: [
        { label: 'Name', value: fresh ? row.newName.trim() : (orgName ?? '') },
        ...(fresh ? [{ label: 'Slug', value: row.newSlug, mono: true }] : []),
        ...(plan ? [{ label: 'Plan', value: fresh ? `${plan} (new)` : plan }] : []),
        {
          label: 'Role',
          value: fresh ? COPY.newAdmin : row.roles.map((r) => ROLE_LABELS[r]).join(', '),
        },
      ],
    });
  }
  sections.push({
    id: 'review',
    title: 'Send',
    edit: false,
    items: [
      { label: 'Expires', value: COPY.expires },
      { label: 'Polaris ID', value: dry ? 'Dry run' : 'Live' },
    ],
  });
  return sections;
}
