import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import type { WizardReviewSection } from '@/web/ui/index.ts';
import { ROLE_LABELS } from '@/web/ui/roles/index.ts';
import { needsOrg, type ProvisionDraft, rowStaff } from './provision-draft.ts';
import type { RoleDef } from './provision-roles.ts';

type StepId = 'person' | 'access' | 'org' | 'review';

/** The Review step: the person, each role, the organization with its plan, and how it is sent. */
export function reviewSections({
  d,
  picked,
  orgs,
  dry,
}: {
  d: ProvisionDraft;
  picked: readonly RoleDef[];
  orgs: readonly { name: string; plan: string | undefined }[];
  dry: boolean;
}): WizardReviewSection<StepId>[] {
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
  if (needsOrg(d)) {
    d.orgs.forEach((row, i) => {
      const fresh = row.mode === 'new';
      const plan = orgs[i]?.plan;
      sections.push({
        id: 'org',
        title: d.orgs.length > 1 ? COPY.orgN(i + 1) : COPY.orgLabel,
        items: [
          { label: 'Name', value: fresh ? row.newName.trim() : (orgs[i]?.name ?? '') },
          ...(fresh ? [{ label: 'Slug', value: row.newSlug, mono: true }] : []),
          ...(plan ? [{ label: 'Plan', value: fresh ? `${plan} (new)` : plan }] : []),
          {
            label: 'Role',
            value: !d.roles.console
              ? 'Staff'
              : fresh
                ? COPY.newAdmin
                : row.roles.map((x) => ROLE_LABELS[x]).join(', '),
          },
          ...(d.roles.console && rowStaff(d, i) ? [{ label: 'Staff', value: 'Linked' }] : []),
        ],
      });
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
